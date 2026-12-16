"""Interactive launcher. No cloud fallback, shell invocation, remote file URLs or profile scanning."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
from medatlas_worker.lecture import digest

def main():
    if sys.version_info < (3,11):
        raise SystemExit('需要 Python 3.11 或更新版本')
    root=Path(input('本次核准的本機教材資料夾（含子目錄，勿選整個磁碟） > ').strip().strip('"') or '!!').resolve(strict=True)
    if not root.is_dir() or root==root.parent or str(root).startswith('//') or str(root).startswith(chr(92)*2):
        raise SystemExit('資料夾不適用')
    work=Path(__file__).resolve().parent/'PrivateMedia'
    if not all(shutil.which(n) for n in ('ffmpeg','ffprobe')):
        print('缺少 ffmpeg／ffprobe，僅能匯入字幕。請另行安裝並加入 PATH。')
    print('可用磁碟空間',shutil.disk_usage(work.parent).free//2**30,'GiB，CPU',os.cpu_count())
    if sys.platform=='win32':
        import ctypes
        info=(ctypes.c_uint32*16)()
        info[0]=64
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(info)):
            print('可用 RAM',int.from_bytes(bytes(info)[16:24],'little')//2**20,'MiB')
    gpu=False
    if shutil.which('nvidia-smi'):
        gpu=subprocess.run(['nvidia-smi','--query-gpu=name,memory.free','--format=csv']).returncode==0
    args=[sys.executable,'-X','utf8','-m','medatlas_worker.media_server',str(root),'--work',str(work)]
    if input('授權 OpenCV 分析影片畫面及比對 PDF？[y/N] ').lower()=='y':
        args.append('--frames')
    mode=input('字幕或僅轉檔 [Enter]／速度 small [s]／品質 medium、turbo 或 large-v3 本機模型路徑 [q] ').lower()
    if mode=='s':
        model=work/'small'
        if not (model/'model.bin').exists():
            if input('首次從 Hugging Face 取得公開 small 模型約 487 MB？[y/N] ').lower()!='y':
                return
            from huggingface_hub import snapshot_download
            os.environ['HF_HUB_DISABLE_TELEMETRY']='1'
            snapshot_download('Systran/faster-whisper-small',revision='536b0662742c02347bc0e980a01041f333bce120',
                              local_dir=model,allow_patterns=['model.bin','config.json','tokenizer.json','vocabulary.txt'],token=False)
        if digest(model/'model.bin')!='3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671':
            raise SystemExit('模型雜湊不符')
        args.extend(['--model',str(model)])
    elif mode=='q':
        model=Path(input('已下載的 faster-whisper 模型資料夾 > ').strip().strip('"')).resolve(strict=True)
        if not (model/'model.bin').is_file():
            raise SystemExit('找不到模型')
        args.extend(['--model',str(model)])
    if mode in ('q','s') and gpu and input('使用已配置的 CUDA float16？[y/N] ').lower()=='y':
        args.append('--cuda')
    os.environ['HF_HUB_OFFLINE']='1'
    raise SystemExit(subprocess.call(args))

if __name__=='__main__':
    main()
