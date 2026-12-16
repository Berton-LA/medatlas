using System.Net;
using MedAtlas.WindowsSync.Core;
using Xunit;

namespace MedAtlas.WindowsSync.Tests;
public class PreparationTests
{
    sealed class Files:HttpMessageHandler
    {
        public int Reads;
        public bool Revoked;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken ct){
            var url=req.RequestUri!;
            var path=url.AbsolutePath;
            if(url.Query.StartsWith("?alt=media")){
                Reads++;
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK){Content=new ByteArrayContent([1,2,3])});
            }
            var json=path switch{
                "/drive/v3/about"=>"""{"user":{"permissionId":"demo"}}""",
                "/drive/v3/files/root"=>"""{"id":"root","name":"approved","mimeType":"application/vnd.google-apps.folder","trashed":false}""",
                "/drive/v3/files/x"=>"""{"id":"x","version":"1","trashed":false,"parents":["root"],"capabilities":{"canDownload":true},"mimeType":"image/png"}""",
                "/drive/v3/files" when Revoked=>"""{"files":[]}""",
                "/drive/v3/files"=>"""
                 {"files":[
                 {"id":"one","name":"path1","mimeType":"application/vnd.google-apps.shortcut","shortcutDetails":{"targetId":"x","targetMimeType":"image/png"}},
                 {"id":"x","name":"image.png","version":"1","mimeType":"image/png","size":"3","capabilities":{"canDownload":true}},
                 {"id":"two","name":"path2","mimeType":"application/vnd.google-apps.shortcut","shortcutDetails":{"targetId":"x","targetMimeType":"image/png"}},
                 {"id":"missing","name":"unapproved","mimeType":"application/vnd.google-apps.shortcut","shortcutDetails":{"targetId":"outside","targetMimeType":"image/png"}},
                 {"id":"loop","name":"cycle","mimeType":"application/vnd.google-apps.shortcut","shortcutDetails":{"targetId":"root","targetMimeType":"application/vnd.google-apps.folder"}}
                 ]}
                 """,
                _=>throw new InvalidOperationException()
            };
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK){Content=new StringContent(json)});
        }
    }

    [Fact] public async Task ThreePathsAndScansOneDownloadThenDisable(){
        var mock=new Files();
        var cfg=new DriveBoundary("acct_demo","root",["root"],null,7,true);
        using var http=new HttpClient(mock){BaseAddress=new Uri("https://www.googleapis.com/")};
        var api=new GoogleCatalog(http);
        var dir=Directory.CreateTempSubdirectory("ma-tests-").FullName;
        using var db=new SyncDatabase(":memory:");
        int extracted=0;
        for(int i=0;i<3;i++){
            var scan=await api.Scan(cfg,"mock",default);
            Assert.Equal(1,scan.PendingShortcuts);
            Assert.Equal(i==0?1:0,GoogleCatalog.Save(db,cfg,scan));
            var state=new ChangeState(null,DateTimeOffset.UtcNow,["root"],1,0,scan.Paths);
            var snapshot=await api.Prepare(dir,cfg,state,GoogleCatalog.Current(db,cfg).Values,"mock",(_,_,_)=>{
                extracted++;return Task.FromResult<string[]>(["index"]);
            },default);
            var row=Assert.Single(snapshot.Rows);
            Assert.Equal(3,row.Paths.Length);
            Assert.Null(GoogleCatalog.Part(dir,snapshot,cfg.Scope,7,"file","../x"));
            Assert.Null(GoogleCatalog.Part(dir,snapshot,cfg.Scope,6,"file",row.Handle));
            Assert.NotNull(GoogleCatalog.Part(dir,snapshot,cfg.Scope,7,"file",row.Handle));
        }
        Assert.Equal(1,extracted);
        Assert.Equal(1,mock.Reads);
        mock.Revoked=true;
        Assert.Equal(1,GoogleCatalog.Save(db,cfg,await api.Scan(cfg,"mock",default)));
        Assert.Empty(GoogleCatalog.Current(db,cfg));
    }
}
