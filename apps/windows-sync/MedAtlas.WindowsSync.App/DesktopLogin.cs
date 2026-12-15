using System.Net;
using System.Text;
using System.Text.Json;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using MedAtlas.WindowsSync.Core;

namespace MedAtlas.WindowsSync.App;

internal sealed class LoginProblem(string explanation) : Exception(explanation);

internal static class DesktopLogin
{
    static string B64(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+','-').Replace('/','_');

    internal static async Task<(string Id,string Secret)> ReadClient(string file,CancellationToken ct)
    {
        try {
            if(new FileInfo(file).Length is <=0 or >65536)throw new LoginProblem("設定檔是空檔或過大，請選 Google Cloud 下載的桌面版 JSON。");
            using var doc=JsonDocument.Parse(await File.ReadAllTextAsync(file,ct));
            if(doc.RootElement.ValueKind!=JsonValueKind.Object || !doc.RootElement.TryGetProperty("installed",out var client))
                throw new LoginProblem("這份 JSON 不是電腦版用戶端，請選擇 Desktop app 的設定檔。");
            var id=client.GetProperty("client_id").GetString();
            var secret=client.GetProperty("client_secret").GetString();
            if(string.IsNullOrWhiteSpace(id)||!id.EndsWith(".apps.googleusercontent.com",StringComparison.Ordinal))
                throw new LoginProblem("設定檔的用戶端識別碼無效。");
            if(string.IsNullOrWhiteSpace(secret))throw new LoginProblem("桌面版設定檔缺少用戶端密鑰，請使用原始下載檔。");
            return (id,secret);
        }
        catch(Exception e) when(e is IOException or UnauthorizedAccessException){
            throw new LoginProblem("Windows 無法讀取選取的檔案。請把原檔存到「下載」後重試。");
        }
        catch(Exception e) when(e is JsonException or KeyNotFoundException or InvalidOperationException){
            throw new LoginProblem("桌面版 JSON 欄位不完整或格式有誤，請核對原始檔。");
        }
    }

    internal static async Task<DriveGrant> Authorize(string file,string email, GoogleCatalog drive,
        Action<string> stage,Func<string,Task> showLogin,Action clearLogin,CancellationToken ct)
    {
        stage("正在檢查桌面版設定檔…");
        var (id,secret)=await ReadClient(file,ct);
        stage("正在啟動本機授權接收器…");
        var state=B64(RandomNumberGenerator.GetBytes(32));
        var verifier=B64(RandomNumberGenerator.GetBytes(48));
        var challenge=B64(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));
        var result=new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var builder=WebApplication.CreateSlimBuilder([]);
        builder.Configuration.Sources.Clear();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(o=>{
            o.Listen(IPAddress.Loopback,0);
            o.AddServerHeader=false;
            o.Limits.MaxRequestBodySize=0;
        });
        await using var app=builder.Build();
        string redirect="";
        app.Run(async (HttpContext ctx)=>{
            var req=ctx.Request;
            ctx.Response.Headers["Cache-Control"]="no-store";
            ctx.Response.Headers["Referrer-Policy"]="no-referrer";
            ctx.Response.Headers["Content-Security-Policy"]="default-src 'none'";
            if(redirect=="" || req.Method!="GET" || req.Path!="/" || "http://"+req.Host.Value+"/"!=redirect ||
                req.Query["state"].ToString()!=state || req.Query["code"].Count>1 ||
                (!req.Query.ContainsKey("code")&&!req.Query.ContainsKey("error"))){
                ctx.Response.StatusCode=400;return;
            }
            ctx.Response.ContentType="text/plain; charset=utf-8";
            var code=req.Query.ContainsKey("error")?"":req.Query["code"].ToString();
            await ctx.Response.WriteAsync("請回到 MedAtlas Windows 助手查看登入結果。可以關閉此分頁。");
            await ctx.Response.CompleteAsync();
            result.TrySetResult(code);
        });
        try {await app.StartAsync(ct);}
        catch(Exception ex) when(ex is IOException or System.Net.Sockets.SocketException or UnauthorizedAccessException){
            throw new LoginProblem("無法啟動 127.0.0.1 的臨時授權接收器。請從檔案總管重新開啟助手。");
        }
        string code;
        try
        {
            var addresses=app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()?.Addresses;
            var address=addresses?.FirstOrDefault(a=>a.StartsWith("http://127.0.0.1:",StringComparison.Ordinal));
            if(!Uri.TryCreate(address,UriKind.Absolute,out var uri)||uri.Host!="127.0.0.1"||uri.Port<1)
                throw new LoginProblem("無法取得本機授權連接埠，請結束助手後重新開啟。");
            redirect=uri.GetLeftPart(UriPartial.Authority)+"/";
            var args=new Dictionary<string,string>{
                ["response_type"]="code",["access_type"]="offline",["prompt"]="consent",
                ["client_id"]=id,["redirect_uri"]=redirect,["scope"]=GoogleCatalog.Scope,["state"]=state,
                ["code_challenge_method"]="S256",["code_challenge"]=challenge};
            using var form=new FormUrlEncodedContent(args);
            var query=await form.ReadAsStringAsync(ct);
            stage("等待 Google 回覆…");
            await showLogin("https://accounts.google.com/o/oauth2/v2/auth?"+query);
            try {code=await result.Task.WaitAsync(TimeSpan.FromMinutes(5),ct);}
            catch(TimeoutException){throw new LoginProblem("五分鐘內未收到授權結果。請重新選取 JSON，使用新網址登入。");}
            if(string.IsNullOrWhiteSpace(code))throw new LoginProblem("Google 未授予權限，請核對所選帳號及 Google 顯示的原因。");
        }
        finally {clearLogin();await app.StopAsync();}
        stage("Google 已回覆，正在交換唯讀授權…");
        try{
            var tokens=await drive.Exchange(new(){["grant_type"]="authorization_code",["client_id"]=id,
                ["client_secret"]=secret,["code_verifier"]=verifier,["code"]=code,["redirect_uri"]=redirect},ct);
            if(string.IsNullOrEmpty(tokens.Refresh))throw new LoginProblem("Google 未提供背景更新授權，請確認已允許唯讀存取。");
            stage("正在比對 Drive 帳號…");
            try {return new(id,secret,tokens.Refresh,await drive.Identity(tokens.Access,ct,email));}
            catch(UnauthorizedAccessException){throw new LoginProblem("無法核對 Google 帳號。請選擇與助手輸入信箱相同的帳號。");}
            catch(DirectoryNotFoundException){throw new LoginProblem("無法讀取 Drive 帳號。請確認專案已啟用 Google Drive API 且帳號允許存取。");}
        }
        catch(UnauthorizedAccessException){throw new LoginProblem("Google 無法交換唯讀授權。請核對桌面用戶端與同意範圍。");}
    }
}