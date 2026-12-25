using System.Net;
using System.Text;
using Lavitree.Infrastructure.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;

namespace Lavitree.Application.Tests;

/// <summary>Gọi Gemini nhận cây: lỗi, chậm hay tắt đều trả null để lượt khám vẫn ra kết quả.</summary>
public class PlantCheckServiceTests
{
    private sealed class Handler(Func<CancellationToken, Task<HttpResponseMessage>> answer) : HttpMessageHandler
    {
        public int Calls { get; private set; }
        public string? Key { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++;
            Key = request.Headers.GetValues("X-Internal-Key").Single();
            return answer(cancellationToken);
        }
    }

    private static HttpResponseMessage Json(HttpStatusCode code, string body) =>
        new(code) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private static Task<string?> Ask(Handler handler, string? enabled = null, CancellationToken cancellationToken = default)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["INTERNAL_API_SECRET"] = "khoa-test", ["PLANT_CHECK_ENABLED"] = enabled, ["PLANT_CHECK_TIMEOUT_SECONDS"] = "1"
        }).Build();
        var http = new HttpClient(handler) { BaseAddress = new Uri("http://agent") };
        return new PlantCheckService(http, config, NullLogger<PlantCheckService>.Instance).IdentifyAsync([1, 2], "image/jpeg", cancellationToken);
    }

    [Fact]
    public async Task Returns_choice_and_sends_internal_key()
    {
        var handler = new Handler(_ => Task.FromResult(Json(HttpStatusCode.OK, "{\"choice\":\"other\",\"confidence\":0.9}")));
        Assert.Equal("other", await Ask(handler));
        Assert.Equal("khoa-test", handler.Key);
    }

    [Fact]
    public async Task Error_bad_body_and_timeout_return_null()
    {
        Assert.Null(await Ask(new Handler(_ => Task.FromResult(Json(HttpStatusCode.ServiceUnavailable, "{}")))));
        Assert.Null(await Ask(new Handler(_ => Task.FromResult(Json(HttpStatusCode.OK, "không phải json")))));
        Assert.Null(await Ask(new Handler(_ => throw new HttpRequestException("mất mạng"))));
        Assert.Null(await Ask(new Handler(async ct => { await Task.Delay(TimeSpan.FromSeconds(30), ct); return Json(HttpStatusCode.OK, "{}"); })));
    }

    [Fact]
    public async Task Switched_off_does_not_call_and_user_cancel_is_not_swallowed()
    {
        var handler = new Handler(_ => Task.FromResult(Json(HttpStatusCode.OK, "{\"choice\":\"other\"}")));
        Assert.Null(await Ask(handler, enabled: "false"));
        Assert.Equal(0, handler.Calls);

        using var cts = new CancellationTokenSource(50);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            Ask(new Handler(async ct => { await Task.Delay(TimeSpan.FromSeconds(30), ct); return Json(HttpStatusCode.OK, "{}"); }), cancellationToken: cts.Token));
    }

    [Theory]
    [InlineData(null, 8)]
    [InlineData("5", 5)]
    [InlineData("0", 8)]
    [InlineData("99", 8)]
    [InlineData("abc", 8)]
    public void Timeout_from_setting(string? value, int seconds) =>
        Assert.Equal(TimeSpan.FromSeconds(seconds), PlantCheckService.TimeoutFrom(value));
}
