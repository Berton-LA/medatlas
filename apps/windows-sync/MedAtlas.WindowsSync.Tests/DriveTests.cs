using System.Net;
using MedAtlas.WindowsSync.Core;
using Xunit;
namespace MedAtlas.WindowsSync.Tests;

public class DriveTests
{
    sealed class Stub:HttpMessageHandler
    {
        public bool Changed,Incomplete;
        public int Scans;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken ct){
            var uri=req.RequestUri!;
            Assert.Equal("www.googleapis.com",uri.Host);
            Assert.Equal("Bearer dummy",req.Headers.Authorization?.ToString());
            var json=uri.AbsolutePath switch{
              "/drive/v3/about"=>"""{"user":{"permissionId":"sample"}}""",
              "/drive/v3/files/folder"=>"""{"id":"folder","name":"school","mimeType":"application/vnd.google-apps.folder","trashed":false}""",
              "/drive/v3/changes/startPageToken"=>"""{"startPageToken":"A"}""",
              "/drive/v3/changes"=>Changed?"""{"changes":[{"fileId":"lecture"}],"newStartPageToken":"C"}""":
                 """{"changes":[{"fileId":"unrelated","file":{"parents":["elsewhere"]}}],"newStartPageToken":"B"}""",
              "/drive/v3/files"=>List(uri.Query),
              _=>throw new InvalidOperationException()
            };
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK){Content=new StringContent(json)});
        }
        string List(string q){
            Assert.DoesNotContain("outside",q);
            if(q.Contains("pageToken=next"))return Incomplete?"""{"incompleteSearch":true,"files":[]}""":"""{"files":[]}""";
            Scans++;
            return Changed?"""{"files":[],"nextPageToken":"next"}""":
              """{"files":[{"name":"file.pdf","id":"lecture","mimeType":"application/pdf","version":"1"},{"name":"link","mimeType":"application/vnd.google-apps.shortcut","id":"short","shortcutDetails":{"targetId":"outside","targetMimeType":"application/vnd.google-apps.folder"}}],"nextPageToken":"next"}""";
        }
    }
    readonly DriveBoundary cfg=new("acct_sample","folder",[],null,1);
    [Fact] public async Task BaselineBoundariesChangesAndRollback()
    {
        var mock=new Stub();
        using var http=new HttpClient(mock){BaseAddress=new Uri("https://www.googleapis.com/")};
        var api=new GoogleCatalog(http);
        using var db=new SyncDatabase(":memory:");
        var first=await api.Update(db,cfg,"dummy",default);
        Assert.Equal(1,first.Total);
        Assert.Equal(1,first.Pending);
        Assert.False(db.ReadDeltaPage(cfg.Scope,1,0).Events.Single().CanDownload);
        var idle=await api.Update(db,cfg,"dummy",default);
        Assert.Equal("B",idle.Token);
        Assert.Equal(1,mock.Scans);
        var baseline=db.ReadDriveState(cfg);
        mock.Changed=mock.Incomplete=true;
        await Assert.ThrowsAsync<InvalidOperationException>(()=>api.Update(db,cfg,"dummy",default));
        Assert.Equal(baseline,db.ReadDriveState(cfg));
        Assert.Equal(1,db.CountDeltaEvents(cfg.Scope));
        mock.Incomplete=false;
        await api.Update(db,cfg,"dummy",default);
        Assert.Equal("disable",db.ReadDeltaPage(cfg.Scope,1,1).Events.Single().Op);
        await api.Update(db,cfg,"dummy",default);
        Assert.Equal(2,db.CountDeltaEvents(cfg.Scope));
    }
    [Fact] public async Task RejectOtherAccountBeforeEnumeration()
    {
        var mock=new Stub();
        using var http=new HttpClient(mock);
        var api=new GoogleCatalog(http);
        await Assert.ThrowsAsync<UnauthorizedAccessException>(()=>api.Scan(cfg with{ AccountKey="acct_other"},"dummy",default));
        Assert.Equal(0,mock.Scans);
    }
    [Fact] public void ProtectAndReloadOnWindows()
    {
        if(!OperatingSystem.IsWindows())return;
        var dir=Path.Combine(Path.GetTempPath(),"medatlas-dpapi-"+Guid.NewGuid().ToString("N"));
        var store=new DpapiSecretStore(dir);
        try{
            store.SetSecret("test","fake-secret");
            store.SetSecret("test","fake-replaced");
            Assert.Equal("fake-replaced",new DpapiSecretStore(dir).GetSecret("test"));
        }finally{store.DeleteSecret("test");}
    }
}
