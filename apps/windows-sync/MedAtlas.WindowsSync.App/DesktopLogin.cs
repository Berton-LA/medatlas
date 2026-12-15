using System.Diagnostics;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using MedAtlas.WindowsSync.Core;

namespace MedAtlas.WindowsSync.App;

internal static class DesktopLogin
{
    static string B64(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+','-').Replace('/','_');
    public static async Task<DriveGrant> Authorize(string file,string email, GoogleCatalog drive,CancellationToken ct)
    {
        if(new FileInfo(file).Length>65536)throw new InvalidDataException();
        using var doc=JsonDocument.Parse(await File.ReadAllBytesAsync(file,ct));
        var client=doc.RootElement.GetProperty("installed");
        var id=client.GetProperty("client_id").GetString()!;
        var secret=client.GetProperty("client_secret").GetString()!;
        if(string.IsNullOrEmpty(secret)||!id.EndsWith(".apps.googleusercontent.com",StringComparison.Ordinal))throw new InvalidDataException();
        var state=B64(RandomNumberGenerator.GetBytes(32));
        var verifier=B64(RandomNumberGenerator.GetBytes(48));
        var challenge=B64(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));
        var result=new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var builder=WebApplication.CreateSlimBuilder([]);
        builder.Configuration.Sources.Clear();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(o=>o.Listen(IPAddress.Loopback,0));
        await using var app=builder.Build();
        string redirect="";
        app.Run(async (HttpContext ctx)=>{
            var req=ctx.Request;
            ctx.Response.Headers["Cache-Control"]="no-store";
            ctx.Response.Headers["Referrer-Policy"]="no-referrer";
            if(redirect==""||req.Method!="GET" || req.Path!="/" || "http://"+req.Host.Value+"/"!=redirect ||
                req.Query["state"].ToString()!=state){ctx.Response.StatusCode=400;return;}
            await ctx.Response.WriteAsync("Return to MedAtlas Windows to check the sign-in result.");
            await ctx.Response.CompleteAsync();
            result.TrySetResult(req.Query["code"].ToString());
        });
        await app.StartAsync(ct);
        try
        {
            redirect=app.Urls.Single().TrimEnd('/')+"/";
            var args=new Dictionary<string,string>{
                ["response_type"]="code",["access_type"]="offline",["prompt"]="consent",["login_hint"]=email,
                ["client_id"]=id,["redirect_uri"]=redirect,["scope"]=GoogleCatalog.Scope,["state"]=state,
                ["code_challenge_method"]="S256",["code_challenge"]=challenge};
            var query=await new FormUrlEncodedContent(args).ReadAsStringAsync(ct);
            Process.Start(new ProcessStartInfo("https://accounts.google.com/o/oauth2/v2/auth?"+query){UseShellExecute=true});
            var code=await result.Task.WaitAsync(TimeSpan.FromMinutes(4),ct);
            if(string.IsNullOrWhiteSpace(code))throw new UnauthorizedAccessException();
            var tokens=await drive.Exchange(new(){["grant_type"]="authorization_code",["client_id"]=id,
                ["client_secret"]=secret,["code_verifier"]=verifier,["code"]=code,["redirect_uri"]=redirect},ct);
            if(string.IsNullOrEmpty(tokens.Refresh))throw new UnauthorizedAccessException();
            return new(id,secret,tokens.Refresh,await drive.Identity(tokens.Access,ct,email));
        }
        finally {await app.StopAsync();}
    }
}
