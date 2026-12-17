"""Local-only controls for the verified media queue. No school requests."""
import argparse
import os
import sqlite3
from pathlib import Path
from speech_queue import drain


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=['status','pause','resume','cancel','retry'])
    parser.add_argument('entry',nargs='?',type=int)
    args=parser.parse_args()
    root=Path(os.environ['LOCALAPPDATA'])/'MedAtlasEEClass'
    pause=root/'pause-speech'
    if not (root/'native.sqlite').is_file():
        print('No vault')
        return
    if args.action=='pause':pause.touch()
    if args.action=='resume':pause.unlink(missing_ok=True)
    db=sqlite3.connect(root/'native.sqlite',timeout=10)
    try:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='speech'").fetchone():
            print('No speech jobs')
            return
        if args.action in ('cancel','retry'):
            if not args.entry:parser.error('Entry required')
            marker=root/('cancel-'+str(args.entry))
            if args.action=='cancel':
                db.execute("UPDATE speech SET state='cancel' WHERE entry=? AND state IN ('pause','queued')",(args.entry,))
                marker.touch()
            else:
                db.execute("UPDATE speech SET state='queued' WHERE entry=? AND state IN ('cancel','failed','pause')",(args.entry,))
                marker.unlink(missing_ok=True)
            db.commit()
        print('Paused' if pause.exists() else 'Enabled')
        for row in db.execute("SELECT entry,state FROM speech ORDER BY entry DESC LIMIT 100"):
            print(*row)
    finally:db.close()
    if args.action in ('resume','retry'):drain(root)

if __name__=='__main__':main()
