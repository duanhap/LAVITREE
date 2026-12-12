using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Text;
using Lavitree.Infrastructure.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace Lavitree.Application.Tests;

/// <summary>TASK-50: MinIO hỏng kiểu gì thì UploadFileAsync cũng phải ném lỗi, không được báo "Uploaded object".</summary>
public class MinioStorageServiceTests
{
    private const string Bucket = "lavitree-diagnoses";
    private const string ObjectName = "a_orig.jpg";

    [Theory]
    [InlineData(1_000)]
    [InlineData(6 * 1024 * 1024)] // trên 5 MiB SDK đi đường tải nhiều phần
    public async Task Upload_PortClosed_Throws(int size)
    {
        var (service, log) = Create(FreePort());
        await Assert.ThrowsAnyAsync<Exception>(() => Upload(service, size));
        Assert.DoesNotContain(log.Messages, m => m.Contains("Uploaded object"));
    }

    [Theory]
    [InlineData("PUT", "/" + Bucket + "/" + ObjectName, 403)]
    [InlineData("PUT", "/" + Bucket + "/" + ObjectName, 404)] // bucket không tồn tại
    [InlineData("PUT", "/" + Bucket + "/" + ObjectName, 500)]
    [InlineData("PUT", "/" + Bucket + "/" + ObjectName, 507)] // đầy ổ đĩa
    [InlineData("PUT", "/" + Bucket + "?policy", 500)]
    public async Task Upload_ServerRejects_Throws(string method, string pathPrefix, int status)
    {
        using var s3 = new FakeS3();
        s3.Fail(method, pathPrefix, status);
        var (service, log) = Create(s3.Port);
        await Assert.ThrowsAnyAsync<Exception>(() => Upload(service, 1_000));
        Assert.DoesNotContain(log.Messages, m => m.Contains("Uploaded object"));
    }

    [Fact]
    public async Task Upload_Ok_ReturnsPublicUrlAndChecksBucketOnce()
    {
        using var s3 = new FakeS3();
        var (service, _) = Create(s3.Port);
        Assert.Equal($"http://public.test/{Bucket}/{ObjectName}", await Upload(service, 1_000));
        await Upload(service, 1_000);
        Assert.Equal(2, s3.Count("PUT", $"/{Bucket}/{ObjectName}"));
        Assert.Equal(1, s3.Count("HEAD", $"/{Bucket}"));
    }

    [Fact]
    public async Task Upload_BucketMissing_CreatesIt()
    {
        using var s3 = new FakeS3();
        s3.Fail("HEAD", $"/{Bucket}", 404);
        var (service, _) = Create(s3.Port);
        await Upload(service, 1_000);
        Assert.Equal(1, s3.Requests.Count(r => r.StartsWith($"PUT /{Bucket}") && !r.Contains("policy") && !r.Contains(ObjectName)));
    }

    [Fact]
    public async Task Upload_AfterFailure_ChecksBucketAgain()
    {
        using var s3 = new FakeS3();
        s3.Fail("PUT", $"/{Bucket}/{ObjectName}", 404);
        var (service, _) = Create(s3.Port);
        await Assert.ThrowsAnyAsync<Exception>(() => Upload(service, 1_000));
        s3.Recover();
        await Upload(service, 1_000);
        Assert.Equal(2, s3.Count("HEAD", $"/{Bucket}"));
    }

    [Fact]
    public async Task Delete_ServerRejects_LogsErrorInsteadOfDeleted()
    {
        using var s3 = new FakeS3();
        s3.Fail("DELETE", $"/{Bucket}/{ObjectName}", 500);
        var (service, log) = Create(s3.Port);
        await service.DeleteFileAsync(Bucket, ObjectName); // dọn rác là best-effort, không ném lỗi
        Assert.Contains(log.Messages, m => m.StartsWith("Error: Failed to delete object"));
        Assert.DoesNotContain(log.Messages, m => m.Contains("Deleted object"));
    }

    private static Task<string> Upload(MinioStorageService service, int size) =>
        service.UploadFileAsync(Bucket, ObjectName, new MemoryStream(new byte[size]), "image/jpeg");

    private static (MinioStorageService, ListLogger) Create(int port)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Minio:Endpoint"] = $"127.0.0.1:{port}",
            ["Minio:PublicUrl"] = "http://public.test",
            ["Minio:AccessKey"] = "unit-test",
            ["Minio:SecretKey"] = "unit-test-secret",
        }).Build();
        var log = new ListLogger();
        return (new MinioStorageService(config, log), log);
    }

    private static int FreePort()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }

    private sealed class ListLogger : ILogger<MinioStorageService>
    {
        public ConcurrentQueue<string> Messages { get; } = new();
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? ex, Func<TState, Exception?, string> format) =>
            Messages.Enqueue($"{level}: {format(state, ex)}");
    }

    /// <summary>Máy chủ S3 giả: mọi request trả 200, trừ những request đã khai báo lỗi.</summary>
    private sealed class FakeS3 : IDisposable
    {
        private readonly HttpListener _listener = new();
        private readonly ConcurrentQueue<(string Method, string Prefix, int Status)> _failures = new();

        public FakeS3()
        {
            Port = FreePort();
            _listener.Prefixes.Add($"http://127.0.0.1:{Port}/");
            _listener.Start();
            _ = Task.Run(ServeAsync);
        }

        public int Port { get; }
        public ConcurrentQueue<string> Requests { get; } = new();
        public void Fail(string method, string prefix, int status) => _failures.Enqueue((method, prefix, status));
        public void Recover() => _failures.Clear();
        public int Count(string method, string path) => Requests.Count(r => r.TrimEnd('/') == $"{method} {path}");
        public void Dispose() => _listener.Close();

        private async Task ServeAsync()
        {
            while (_listener.IsListening)
            {
                HttpListenerContext ctx;
                try { ctx = await _listener.GetContextAsync(); }
                catch (Exception) { return; } // listener đã đóng
                var path = ctx.Request.RawUrl ?? "/";
                Requests.Enqueue($"{ctx.Request.HttpMethod} {path}");
                await ctx.Request.InputStream.CopyToAsync(Stream.Null);
                var fail = _failures.FirstOrDefault(f => f.Method == ctx.Request.HttpMethod && path.Replace("/?", "?").StartsWith(f.Prefix));
                ctx.Response.StatusCode = fail.Method == null ? 200 : fail.Status;
                ctx.Response.Headers["ETag"] = "\"0\"";
                if (fail.Method != null && ctx.Request.HttpMethod != "HEAD")
                {
                    ctx.Response.ContentType = "application/xml";
                    ctx.Response.OutputStream.Write(Encoding.UTF8.GetBytes("<Error><Code>Failed</Code><Message>loi gia lap</Message></Error>"));
                }
                ctx.Response.Close();
            }
        }
    }
}
