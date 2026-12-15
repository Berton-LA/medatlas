using System.Collections.Specialized;
using System.Net;
using System.Text;
using MedAtlas.WindowsSync.Core;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.Logging;

namespace MedAtlas.WindowsSync.App;

internal static class WindowsLocalHost
{
    public static WebApplication Create(LoopbackServer api)
    {
        var builder = WebApplication.CreateSlimBuilder(Array.Empty<string>());
        // No endpoint configuration or request logging from environment or appsettings.
        builder.Configuration.Sources.Clear();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(options =>
        {
            options.Listen(IPAddress.Loopback, api.Port);
            options.Limits.MaxRequestBodySize = 16384;
            options.Limits.RequestHeadersTimeout = TimeSpan.FromSeconds(10);
            options.AddServerHeader = false;
        });
        var app = builder.Build();
        app.Run(async (HttpContext ctx) =>
        {
            ctx.Response.Headers["Cache-Control"] = "no-store";
            var req = ctx.Request;
            if (ctx.Connection.RemoteIpAddress is not { } address || !IPAddress.IsLoopback(address) ||
                req.Host.Value != $"127.0.0.1:{api.Port}" ||
                req.Headers["Origin"].ToString() != PairingAndSecurity.OfficialOrigin)
            {
                ctx.Response.StatusCode = 403;
                return;
            }
            if (req.ContentLength is > 16384 || (req.ContentLength is null && req.Method == "POST") ||
                req.Headers.ContainsKey("Transfer-Encoding"))
            {
                ctx.Response.StatusCode = 413;
                return;
            }
            var headers = new NameValueCollection(StringComparer.OrdinalIgnoreCase);
            foreach (var item in req.Headers) headers.Add(item.Key, item.Value.ToString());
            var query = new NameValueCollection(StringComparer.Ordinal);
            foreach (var item in req.Query) query.Add(item.Key, item.Value.ToString());
            var bytes = new byte[(int)(req.ContentLength ?? 0)];
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
            timeout.CancelAfter(TimeSpan.FromSeconds(5));
            try { await req.Body.ReadExactlyAsync(bytes.AsMemory(), timeout.Token); }
            catch (Exception ex) when (ex is IOException or OperationCanceledException)
            {
                ctx.Response.StatusCode = 408;
                return;
            }
            var raw = ctx.Features.Get<IHttpRequestFeature>()?.RawTarget ?? "";
            var request = new LocalRequest(req.Method, raw, headers, query, Encoding.UTF8.GetString(bytes));
            var result = await api.DispatchAsync(request, ctx.RequestAborted);
            ctx.Response.StatusCode = result.StatusCode;
            foreach (string? key in result.Headers.AllKeys)
                if (key != null) ctx.Response.Headers[key] = result.Headers[key];
            if (result.StatusCode == 204) return;
            ctx.Response.ContentType = "application/json; charset=utf-8";
            await ctx.Response.Body.WriteAsync(result.Body, ctx.RequestAborted);
        });
        return app;
    }
}
