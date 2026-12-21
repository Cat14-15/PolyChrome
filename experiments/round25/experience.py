"""Local, explicitly curated experience retrieval prototype; no model or network calls."""
import json
import re
import sqlite3
from pathlib import Path

TOKEN = re.compile(r"[A-Za-z_][A-Za-z_0-9]*|[0-9]+|[가-힣]+")
MAX_TEXT = 6000


def terms(text):
    return set(TOKEN.findall(text.lower()))


def connect(path):
    db = sqlite3.connect(path)
    db.execute("""CREATE TABLE IF NOT EXISTS experience (
        id TEXT PRIMARY KEY, domain TEXT NOT NULL, engine_version TEXT NOT NULL,
        project_hash TEXT NOT NULL, task_id TEXT NOT NULL, split TEXT NOT NULL,
        problem TEXT NOT NULL, guidance TEXT NOT NULL, evidence TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('candidate','approved','revoked')),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")
    return db


def add(db, record):
    required = ('id','domain','engine_version','project_hash','task_id','split',
                'problem','guidance','evidence')
    if set(record) != set(required):
        raise ValueError('exact required fields only; approval is a separate action')
    if any(not isinstance(record[k], str) or not record[k].strip() for k in required):
        raise ValueError('all fields must be nonempty strings')
    if any(len(record[k]) > MAX_TEXT for k in required):
        raise ValueError('record field exceeds size limit')
    if record['split'] != 'development':
        raise ValueError('only development records may be stored')
    with db:
        db.execute('INSERT INTO experience (id,domain,engine_version,project_hash,task_id,split,problem,guidance,evidence,status) VALUES (?,?,?,?,?,?,?,?,?,?)',
                   tuple(record[k] for k in required) + ('candidate',))


def set_status(db, record_id, status):
    if status not in ('approved','revoked'):
        raise ValueError('invalid status')
    with db:
        changed = db.execute('UPDATE experience SET status=? WHERE id=?', (status, record_id)).rowcount
        if changed != 1:
            raise ValueError('unknown record')


def search(db, *, domain, engine_version, project_hash, task_id, query, limit=3):
    if not all(isinstance(v, str) and v.strip() for v in (domain,engine_version,project_hash,task_id,query)):
        raise ValueError('search context must be explicit')
    if not isinstance(limit,int) or not 1 <= limit <= 5:
        raise ValueError('limit must be 1..5')
    words = terms(query)
    rows = db.execute('''SELECT id,problem,guidance,evidence,project_hash,task_id FROM experience
                         WHERE status='approved' AND split='development' AND domain=? AND engine_version=?
                         AND project_hash<>? AND task_id<>?''',
                      (domain,engine_version,project_hash,task_id)).fetchall()
    ranked = []
    for rid,problem,guidance,evidence,source_project,source_task in rows:
        overlap = len(words & terms(problem))
        if overlap:
            ranked.append({'id':rid,'problem':problem,'guidance':guidance,'evidence':evidence,
                           'source_project':source_project,'source_task':source_task,'overlap':overlap})
    return sorted(ranked, key=lambda x:(-x['overlap'],x['id']))[:limit]


def demo():
    """Synthetic data only; approval here demonstrates the workflow, not verification."""
    db = connect(':memory:')
    add(db, dict(id='example',domain='Unity',engine_version='demo',project_hash='project-A',
                 task_id='task-A',split='development',problem='Clamp a resource amount to zero',
                 guidance='Consider negative values and boundary tests.',
                 evidence='Synthetic demonstration; no Unity validation claimed.'))
    set_status(db,'example','approved')
    print(json.dumps(search(db,domain='Unity',engine_version='demo',project_hash='project-B',
                            task_id='task-B',query='resource amount clamp'),ensure_ascii=False,indent=2))
    db.close()


if __name__ == '__main__':
    demo()
