using System;
using System.IO;
using System.Net;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Minio;
using Minio.DataModel.Args;
using Minio.DataModel.Result;
using Minio.Exceptions;
using Minio.Handlers;
using Lavitree.Application.Interfaces;

namespace Lavitree.Infrastructure.Services;

public class MinioStorageService : IMinioStorageService
{
    private readonly IMinioClient _minioClient;
    private readonly string _publicUrl;
    private readonly ILogger<MinioStorageService> _logger;
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, bool> _initializedBuckets = new();

    public MinioStorageService(IConfiguration configuration, ILogger<MinioStorageService> logger)
    {
        _logger = logger;

        // BUG-78: appsettings.json không ghi sẵn localhost nữa nên MINIO_ENDPOINT / MINIO_PUBLIC_URL trong .env
        // có hiệu lực khi chạy `dotnet run`. Docker dùng Minio__Endpoint / Minio__PublicUrl.
        var endpoint = FirstConfigured(configuration["Minio:Endpoint"], Environment.GetEnvironmentVariable("MINIO_ENDPOINT"))
            ?? "localhost:9000";

        // BUG-43: "minioadmin" là mật khẩu mặc định ai cũng biết, chỉ dùng khi chạy máy dev.
        // Production thiếu khóa thì dừng khởi động, không lặng lẽ chạy với khóa yếu.
        var accessKey = RequireCredential(configuration["Minio:AccessKey"], "MINIO_ACCESS_KEY");
        var secretKey = RequireCredential(configuration["Minio:SecretKey"], "MINIO_SECRET_KEY");

        _publicUrl = FirstConfigured(configuration["Minio:PublicUrl"], Environment.GetEnvironmentVariable("MINIO_PUBLIC_URL"))
            ?? "http://localhost:9000";

        // Remove http:// or https:// if provided in endpoint
        var cleanEndpoint = endpoint.Replace("http://", "").Replace("https://", "").TrimEnd('/');
        var isContainer = Environment.GetEnvironmentVariable("DOTNET_RUNNING_IN_CONTAINER") == "true";
        if (isContainer && (cleanEndpoint.Contains("localhost") || cleanEndpoint.Contains("127.0.0.1")))
        {
            cleanEndpoint = "minio:9000";
        }
        bool useSsl = endpoint.StartsWith("https://", StringComparison.OrdinalIgnoreCase);

        _minioClient = new MinioClient()
            .WithEndpoint(cleanEndpoint)
            .WithCredentials(accessKey, secretKey)
            .WithSSL(useSsl)
            .WithRetryPolicy(new ThrowOnErrorHandler()) // TASK-50: không có dòng này thì MinIO chết vẫn báo tải ảnh thành công
            .Build();
    }

    private static string? FirstConfigured(params string?[] values) =>
        values.FirstOrDefault(v => !string.IsNullOrWhiteSpace(v))?.Trim();

    private static string RequireCredential(string? configured, string envName)
    {
        var value = !string.IsNullOrWhiteSpace(configured) ? configured : Environment.GetEnvironmentVariable(envName);
        if (!string.IsNullOrWhiteSpace(value)) return value;

        var environment = Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT")
            ?? Environment.GetEnvironmentVariable("DOTNET_ENVIRONMENT");
        if (string.Equals(environment, "Development", StringComparison.OrdinalIgnoreCase)) return "minioadmin";

        throw new InvalidOperationException($"Chưa cấu hình {envName} cho MinIO (không dùng khóa mặc định ngoài môi trường Development).");
    }

    public async Task EnsureBucketExistsAsync(string bucketName, CancellationToken cancellationToken = default)
    {
        if (_initializedBuckets.ContainsKey(bucketName))
        {
            return;
        }

        // TASK-50: lỗi ở đây phải ném ra để nơi tải ảnh biết là chưa lưu được, không nuốt.
        if (!await BucketExistsAsync(bucketName, cancellationToken))
        {
            try
            {
                await _minioClient.MakeBucketAsync(new MakeBucketArgs().WithBucket(bucketName), cancellationToken);
                _logger.LogInformation("Bucket {BucketName} created successfully.", bucketName);
            }
            catch (MinioException) when (!cancellationToken.IsCancellationRequested)
            {
                // Hai request đầu tiên cùng tạo bucket: bên tới sau bị từ chối nhưng bucket đã có, đi tiếp được
                if (!await BucketExistsAsync(bucketName, cancellationToken)) throw;
            }
        }

        // Security Policy: Only s3:GetObject allowed for objects, NO s3:ListBucket
        var policyJson = $@"{{
            ""Version"": ""2012-10-17"",
            ""Statement"": [
                {{
                    ""Effect"": ""Allow"",
                    ""Principal"": {{""AWS"": [""*""]}},
                    ""Action"": [""s3:GetObject""],
                    ""Resource"": [""arn:aws:s3:::{bucketName}/*""]
                }}
            ]
        }}";

        var spArgs = new SetPolicyArgs().WithBucket(bucketName).WithPolicy(policyJson);
        await _minioClient.SetPolicyAsync(spArgs, cancellationToken);
        _logger.LogInformation("Bucket policy applied to {BucketName}: s3:GetObject only (ListBucket denied).", bucketName);

        _initializedBuckets.TryAdd(bucketName, true);
    }

    private Task<bool> BucketExistsAsync(string bucketName, CancellationToken cancellationToken) =>
        _minioClient.BucketExistsAsync(new BucketExistsArgs().WithBucket(bucketName), cancellationToken);

    public async Task<string> UploadFileAsync(string bucketName, string objectName, Stream stream, string contentType, CancellationToken cancellationToken = default)
    {
        await EnsureBucketExistsAsync(bucketName, cancellationToken);

        if (stream.CanSeek)
        {
            stream.Position = 0;
        }

        var putObjectArgs = new PutObjectArgs()
            .WithBucket(bucketName)
            .WithObject(objectName)
            .WithStreamData(stream)
            .WithObjectSize(stream.Length)
            .WithContentType(contentType);

        try
        {
            await _minioClient.PutObjectAsync(putObjectArgs, cancellationToken);
        }
        catch
        {
            // Bucket có thể đã mất (MinIO bị thay ổ đĩa): lần sau kiểm tra và tạo lại thay vì lỗi tới khi khởi động lại Core
            _initializedBuckets.TryRemove(bucketName, out _);
            throw;
        }
        _logger.LogInformation("Uploaded object {ObjectName} to bucket {BucketName}.", objectName, bucketName);

        return GetPublicUrl(bucketName, objectName);
    }

    public async Task DeleteFileAsync(string bucketName, string objectName, CancellationToken cancellationToken = default)
    {
        try
        {
            var removeArgs = new RemoveObjectArgs()
                .WithBucket(bucketName)
                .WithObject(objectName);
            await _minioClient.RemoveObjectAsync(removeArgs, cancellationToken);
            _logger.LogInformation("Deleted object {ObjectName} from bucket {BucketName}.", objectName, bucketName);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to delete object {ObjectName} from bucket {BucketName}.", objectName, bucketName);
        }
    }

    public string GetPublicUrl(string bucketName, string objectName)
    {
        var cleanBaseUrl = _publicUrl.TrimEnd('/');
        return $"{cleanBaseUrl}/{bucketName}/{objectName}";
    }

    /// <summary>
    /// TASK-50: SDK Minio 6.0.4 bắt mọi lỗi HTTP (mất kết nối, 403, 500...) rồi cất vào <see cref="ResponseResult.Exception"/>,
    /// nhưng PutObject (ảnh dưới 5 MiB), SetPolicy, RemoveObject không đọc trường đó, còn BucketExists coi lỗi kết nối là
    /// "bucket có tồn tại". Riêng 404 "NoSuchBucket" thì SDK không cất lỗi nào cả. Handler này bọc mọi request của SDK
    /// và ném lỗi ra, nên không phải nhớ kiểm tra ở từng lệnh. Không thử lại (retry).
    /// </summary>
    private sealed class ThrowOnErrorHandler : IRetryPolicyHandler
    {
        public async Task<ResponseResult> Handle(Func<Task<ResponseResult>> executeRequestCallback)
        {
            var result = await executeRequestCallback();

            // HEAD 404 (kiểm tra bucket) đã có sẵn BucketNotFoundException để BucketExistsAsync trả về false
            var error = result.Exception;
            if (error == null && result.StatusCode == HttpStatusCode.NotFound)
            {
                error = new MinioException($"MinIO trả 404 cho {result.Request.Method} {result.Request.RequestUri?.AbsolutePath}");
            }
            if (error == null) return result;

            result.Dispose();
            throw error;
        }
    }
}
