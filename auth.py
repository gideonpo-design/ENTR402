"""Accounts, sign-in sessions and course access for Fairway (Python stdlib only).

Passwords are stored only as salted PBKDF2-SHA256 hashes. A session is a random token in an HttpOnly cookie;
the database keeps only the token's SHA-256, so a copied database cannot be used to sign in.
Every course belongs to its members: a superintendent manages it and its team, a technician works its orders."""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
import time

ITER = 200_000
SESSION_DAYS = 14
LOCK_AFTER, LOCK_MIN = 5, 10            # 5 wrong passwords lock the account for 10 minutes
ROLES = ("superintendent", "technician")
DEFAULT_PRIVACY = {"show_name": True,     # my name on work-order updates and service records (else my role)
                   "attach_gps": True}    # my phone's position on updates I save from the field
DEFAULT_COURSE_PRIVACY = {"tech_sees": "all"}  # technicians see every open order, or only those assigned to them


def schema(cx):
    cx.execute("create table if not exists users(id text primary key, username text unique collate nocase, name text, pw text, created text, settings text)")
    cx.execute("create table if not exists sessions(token text primary key, user_id text, created real, expires real, agent text)")
    cx.execute("create table if not exists members(user_id text, course_id text, role text, added text, added_by text, primary key(user_id, course_id))")
    cx.execute("create table if not exists failures(username text collate nocase, at real)")


def hash_pw(pw, salt=None):
    salt = salt or secrets.token_hex(16)
    return f"pbkdf2_sha256${ITER}${salt}${hashlib.pbkdf2_hmac('sha256', pw.encode(), bytes.fromhex(salt), ITER).hex()}"


def check_pw(pw, stored):
    try:
        _, it, salt, h = stored.split("$")
        got = hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), int(it)).hex()
    except (ValueError, AttributeError):
        return False
    return hmac.compare_digest(got, h)


def valid_username(u):
    return bool(re.fullmatch(r"[A-Za-z0-9_.-]{3,32}", u or ""))


def pw_problem(pw):
    if len(pw or "") < 8:
        return "Use at least 8 characters"
    if pw.lower() == pw or not re.search(r"\d", pw):
        return "Use at least one capital letter and one number"
    return None


def _user(row):
    if not row:
        return None
    s = json.loads(row[5] or "{}")
    return {"id": row[0], "username": row[1], "name": row[2], "pw": row[3], "created": row[4], "privacy": {**DEFAULT_PRIVACY, **s.get("privacy", {})}}


def user_by_name(cx, username):
    return _user(cx.execute("select * from users where username=?", (username,)).fetchone())


def user_by_id(cx, uid):
    return _user(cx.execute("select * from users where id=?", (uid,)).fetchone())


def create_user(cx, username, password, name, now):
    if not valid_username(username):
        raise ValueError("Username: 3–32 letters, numbers, dots, dashes or underscores")
    if user_by_name(cx, username):
        raise ValueError("That username is taken")
    p = pw_problem(password)
    if p:
        raise ValueError(p)
    uid = "u-" + secrets.token_hex(6)
    cx.execute("insert into users values(?,?,?,?,?,?)", (uid, username, (name or username).strip()[:60], hash_pw(password), now, json.dumps({"privacy": DEFAULT_PRIVACY})))
    return user_by_id(cx, uid)


def set_password(cx, uid, password):
    p = pw_problem(password)
    if p:
        raise ValueError(p)
    cx.execute("update users set pw=? where id=?", (hash_pw(password), uid))


def set_privacy(cx, uid, changes):
    u = user_by_id(cx, uid)
    pv = {**u["privacy"], **{k: bool(v) for k, v in changes.items() if k in DEFAULT_PRIVACY}}
    cx.execute("update users set settings=? where id=?", (json.dumps({"privacy": pv}), uid))
    return pv


def locked(cx, username):
    n = cx.execute("select count(*) from failures where username=? and at>?", (username, time.time() - LOCK_MIN * 60)).fetchone()[0]
    return n >= LOCK_AFTER


def login(cx, username, password, agent=""):
    """Returns (user, token) or raises ValueError with a message that does not say which part was wrong."""
    if locked(cx, username):
        raise ValueError(f"Too many tries. Wait {LOCK_MIN} minutes and try again")
    u = user_by_name(cx, username)
    if not u or not check_pw(password, u["pw"]):
        cx.execute("insert into failures values(?,?)", (username, time.time()))
        cx.commit()
        raise ValueError("Wrong username or password")
    cx.execute("delete from failures where username=?", (username,))
    return u, new_session(cx, u["id"], agent)


def new_session(cx, uid, agent=""):
    token = secrets.token_urlsafe(32)
    cx.execute("insert into sessions values(?,?,?,?,?)", (hashlib.sha256(token.encode()).hexdigest(), uid, time.time(), time.time() + SESSION_DAYS * 86400, agent[:120]))
    return token


def session_user(cx, token):
    if not token:
        return None
    r = cx.execute("select user_id, expires from sessions where token=?", (hashlib.sha256(token.encode()).hexdigest(),)).fetchone()
    if not r or r[1] < time.time():
        return None
    return user_by_id(cx, r[0])


def end_session(cx, token):
    cx.execute("delete from sessions where token=?", (hashlib.sha256((token or "").encode()).hexdigest(),))


def end_all_sessions(cx, uid, keep=None):
    keep_h = hashlib.sha256(keep.encode()).hexdigest() if keep else ""
    cx.execute("delete from sessions where user_id=? and token<>?", (uid, keep_h))


def delete_user(cx, uid):
    for t in ("sessions", "members"):
        cx.execute(f"delete from {t} where user_id=?", (uid,))
    cx.execute("delete from users where id=?", (uid,))


def role_in(cx, uid, cid):
    r = cx.execute("select role from members where user_id=? and course_id=?", (uid, cid)).fetchone()
    return r[0] if r else None


def courses_of(cx, uid):
    return [{"course_id": r[0], "role": r[1]} for r in cx.execute("select course_id, role from members where user_id=? order by added", (uid,))]


def team(cx, cid):
    return [{"user_id": r[0], "username": r[1], "name": r[2], "role": r[3], "added": r[4], "added_by": r[5]} for r in
            cx.execute("select u.id, u.username, u.name, m.role, m.added, m.added_by from members m join users u on u.id=m.user_id where m.course_id=? order by m.role desc, u.name", (cid,))]


def add_member(cx, uid, cid, role, now, by=""):
    if role not in ROLES:
        raise ValueError("Role must be superintendent or technician")
    cx.execute("insert or replace into members values(?,?,?,?,?)", (uid, cid, role, now, by))


def remove_member(cx, uid, cid):
    cx.execute("delete from members where user_id=? and course_id=?", (uid, cid))


def superintendents(cx, cid):
    return cx.execute("select count(*) from members where course_id=? and role='superintendent'", (cid,)).fetchone()[0]
