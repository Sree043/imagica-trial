#!/usr/bin/env python3
"""Add, change or remove Imagica Quotes team accounts (username + password).

Run from the quote tool folder:   python3 tools/manage-users.py
Passwords are typed privately (nothing is shown) and only a salted PBKDF2-SHA256
hash is written into js/config.js; the password itself is never saved anywhere.
Afterwards, publish js/config.js to GitHub (or ask Claude to).
"""
import getpass
import hashlib
import json
import os
import re
import secrets
import sys

ITERATIONS = 210_000
CONFIG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "js", "config.js")
LINE = re.compile(r"^window\.IMAGICA_USERS = (.*);$", re.M)


def load():
    with open(CONFIG, encoding="utf-8") as f:
        text = f.read()
    m = LINE.search(text)
    if not m:
        sys.exit("Couldn't find the IMAGICA_USERS line in js/config.js — nothing was changed.")
    return text, json.loads(m.group(1))


def save(text, users):
    line = "window.IMAGICA_USERS = " + json.dumps(users, ensure_ascii=False) + ";"
    with open(CONFIG, "w", encoding="utf-8") as f:
        f.write(LINE.sub(lambda _: line, text, count=1))


def ask_password():
    while True:
        first = getpass.getpass("  Password (at least 8 characters, typing is hidden): ")
        if len(first) < 8:
            print("  Please use at least 8 characters.\n")
            continue
        if getpass.getpass("  Type it again: ") != first:
            print("  Those didn't match — let's try again.\n")
            continue
        return first


def hashed(username, password):
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), ITERATIONS).hex()
    return {"user": username, "salt": salt, "iterations": ITERATIONS, "hash": digest}


def main():
    text, users = load()
    while True:
        print("\nImagica Quotes — team accounts")
        print("  Accounts:", ", ".join(u["user"] for u in users) if users else "(none yet)")
        choice = input("\n  [a] Add / change password   [r] Remove   [q] Save & quit\n  > ").strip().lower()
        if choice == "a":
            name = input("  Username: ").strip().lower()
            if not re.fullmatch(r"[a-z0-9._-]{3,30}", name):
                print("  Use 3–30 letters, numbers, dots, dashes or underscores (no spaces).")
                continue
            entry = hashed(name, ask_password())
            users = [u for u in users if u["user"] != name] + [entry]
            print(f"  ✓ {name} is ready.")
        elif choice == "r":
            name = input("  Username to remove: ").strip().lower()
            if name not in [u["user"] for u in users]:
                print("  No account with that username.")
                continue
            users = [u for u in users if u["user"] != name]
            print(f"  ✓ {name} removed.")
        elif choice == "q":
            save(text, users)
            print("\n✓ Saved in js/config.js. Tell Claude 'done' and it will publish it.")
            return 0


if __name__ == "__main__":
    sys.exit(main())
