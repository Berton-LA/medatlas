using MedAtlas.WindowsSync.Core;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;

namespace MedAtlas.WindowsSync.App;

internal static class LoginSmoke
{
    sealed class TestHandler:HttpMessageHandler
    {
        public string? Challenge;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {
            if(request.RequestUri!.Host=="oauth2.googleapis.com")
            {
                var body=QueryHelpers.ParseQuery(await request.Content!.ReadAsStringAsync(ct));
                var actual=WebEncoders.Base64UrlEncode(SHA256.HashData(Encoding.ASCII.GetBytes(body["code_verifier"].ToString())));
                if(actual!=Challenge || body["code"]!="demo-code")throw new Exception("PKCE");
                return new(HttpStatusCode.OK){Content=new StringContent("""{"access_token":"demo","refresh_token":"demo-refresh"}""")};
            }
            if(request.RequestUri.Host!="www.googleapis.com")throw new Exception("unexpected domain");
            return new(HttpStatusCode.OK){Content=new StringContent("""{"user":{"permissionId":"test","emailAddress":"demo@example.invalid"}}""")};
        }
    }
    public static async Task<int> Run()
    {
        var file=Path.GetTempFileName();
        try {
            await File.WriteAllTextAsync(file,"""{"web":{}}""");
            try {await DesktopLogin.ReadClient(file,default);return 1;}catch(LoginProblem){}
            await File.WriteAllTextAsync(file,"""{"installed":{"client_id":"test.apps.googleusercontent.com","client_secret":"dummy-private"}}""",new UTF8Encoding(true));
            var handler=new TestHandler();
            using var mock=new HttpClient(handler);
            using var http=new HttpClient(new HttpClientHandler{UseProxy=false,AllowAutoRedirect=false});
            var cleared=false;
            async Task Simulate(string url)
            {
                var uri=new Uri(url);
                var q=QueryHelpers.ParseQuery(uri.Query);
                if(uri.GetLeftPart(UriPartial.Path)!="https://accounts.google.com/o/oauth2/v2/auth" ||
                   q["scope"]!=GoogleCatalog.Scope||q["code_challenge_method"]!="S256" ||
                   q["access_type"]!="offline"||q["state"].ToString().Length<32||
                   url.Contains("dummy-private")||url.Contains("code_verifier")||url.Contains("demo%40"))throw new Exception("request");
                handler.Challenge=q["code_challenge"];
                var redirect=q["redirect_uri"].ToString();
                if(new Uri(redirect).Host!="127.0.0.1")throw new Exception("callback");
                if((await http.GetAsync(redirect+"?code=bad&state=wrong")).StatusCode!=HttpStatusCode.BadRequest)throw new Exception("state");
                if(!(await http.GetAsync(redirect+"?code=demo-code&state="+q["state"])).IsSuccessStatusCode)throw new Exception("callback");
            }
            using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(15));
            var g=await DesktopLogin.Authorize(file,"demo@example.invalid",new(mock),_=>{},Simulate,()=>cleared=true,timeout.Token);
            if(!cleared||g.AccountKey!="acct_test")return 2;
            try {
                await DesktopLogin.Authorize(file,"wrong@example.invalid",new(mock),_=>{},Simulate,()=>{},timeout.Token);
                return 3;
            } catch(LoginProblem e) when(e.Message.Contains("核對 Google 帳號")){}
            Console.WriteLine("PASS desktop client validation, BOM, loopback, state, PKCE, simulated exchange, account check, cleanup");
            return 0;
        }finally{File.Delete(file);}
    }
}