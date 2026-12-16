import { useState } from 'react';
import { pairWithWindowsHelper, probeWindowsSyncHelper, verifyWindowsPairing } from '../engines/windowsSyncClient';

import {configureCatalog,disableCatalog,receive} from '../engines/windowsCatalog';

export function WindowsPairing() {
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [code, setCode] = useState('');
  const [fp, setFp] = useState('');
  const [msg, setMsg] = useState('尚未檢查。僅在本機 Windows 使用，平板可直接使用網頁教材庫。');

  const [linked,setLinked]=useState(false);
  async function run(task:()=>Promise<string>){
    setBusy(true); setMsg('核對中，若是初次啟用請回 Windows 助手確認範圍。');
    try{setMsg(await task());}catch{setMsg('未能更新。已保留先前清冊，請檢查助手與授權。');}
    finally{setBusy(false);}
  }
  async function check(pair: boolean) {
    if (busy) return;
    setBusy(true);
    setReady(false);
    setFp('');
    setMsg('檢查本機助手中…');
    try {
      const res = await probeWindowsSyncHelper();
      if (!res.reachable) {
        setMsg('本裝置無法查詢助手。請確認助手已啟動，且瀏覽器允許本機連線。');
        return;
      }
      if (res.health?.requiresLocalConfirmation !== true || res.health.port !== 11436) {
        setMsg('助手不支援在電腦確認配對，請先更新助手。');
        return;
      }
      if (pair) {
        const result = await pairWithWindowsHelper(code, undefined, value => {
          setFp(value);
          setMsg('請比對 Windows 助手顯示的指紋。相同才在助手按「是」。');
        });
        if (!result.paired) {
          setMsg('配對未完成。請在助手產生新碼，確認後重試。');
          setReady(true);
          return;
        }
      }
      const verified = await verifyWindowsPairing();
      setReady(!verified);setLinked(verified);
      setMsg(verified ? '裝置已配對。請在助手登入 Google，再啟用或接收清冊。' : '助手可回應，請在助手產生配對碼。');
    } catch {
      setMsg('無法核對配對。請檢查本機連線和瀏覽器儲存權限。');
    } finally {
      setBusy(false);
      setCode('');
      setFp('');
    }
  }
  return <details className="card-subtle" style={{ maxWidth: '100%', overflowWrap: 'anywhere' }}>
    <summary>Windows 助手與自動更新教材清冊</summary>
    <p className="small"><a href="./MedAtlas-Windows-12.5.4.zip" download>下載 Windows 助手 12.5.4 · x64</a>　<a href="./MedAtlas-Windows-12.5.4.zip.sha256" target="_blank" rel="noreferrer">SHA-256</a></p>
    <p className="small">核對雜湊後解壓至個人資料夾，開啟 MedAtlasWindowsSync.exe。先連結同步 B，配對時比對指紋。舊版請重新按「啟用教材清冊同步」核准原檔與索引。移除時取消登入自啟、撤銷配對、結束後移除程式。設定及教材會保留。</p>
    <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void check(false)}>檢查本機配對</button>
    <p role="status">{msg}</p>
    {linked && <div className="row" style={{flexWrap:'wrap'}}>
      <button className="btn btn-sm" disabled={busy} onClick={()=>void run(configureCatalog)}>啟用教材清冊同步</button>
      <button className="btn btn-sm" disabled={busy} onClick={()=>void run(receive)}>接收清冊與查看進度</button>
    </div>}
    <button className="btn btn-sm" disabled={busy} onClick={()=>{disableCatalog();setMsg('已停止此瀏覽器收件。要停止掃描，請在助手按暫停。');}}>停止本機自動收件</button>
    {fp && <strong>裝置指紋 {fp}</strong>}
    {ready && <div className="row" style={{ flexWrap: 'wrap' }}>
      <input className="input" style={{ maxWidth: '12rem' }} aria-label="六位數配對碼" type="password"
        inputMode="numeric" autoComplete="off" maxLength={6} value={code}
        onChange={e => setCode(e.target.value.replace(/\D/g, ''))} />
      <button type="button" className="btn btn-sm btn-primary" disabled={busy || code.length !== 6}
        onClick={() => void check(true)}>配對這台電腦</button>
    </div>}
  </details>;
}
