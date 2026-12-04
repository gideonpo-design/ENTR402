import os
import sqlite3
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import auth as A  # noqa: E402


class Auth(unittest.TestCase):
    def setUp(self):
        self.cx = sqlite3.connect(":memory:")
        A.schema(self.cx)
        self.u = A.create_user(self.cx, "super1", "Fairway2026", "Pat", "2026-12-04")

    def test_password_is_hashed_not_stored(self):
        stored = self.cx.execute("select pw from users").fetchone()[0]
        self.assertNotIn("Fairway2026", stored)
        self.assertTrue(A.check_pw("Fairway2026", stored))
        self.assertFalse(A.check_pw("fairway2026", stored))

    def test_weak_passwords_and_bad_usernames_refused(self):
        for pw in ("short1A", "alllowercase1", "NoNumbersHere"):
            with self.assertRaises(ValueError):
                A.create_user(self.cx, "x" + pw[:3].lower(), pw, "", "")
        with self.assertRaises(ValueError):
            A.create_user(self.cx, "a b", "Fairway2026", "", "")
        with self.assertRaises(ValueError):
            A.create_user(self.cx, "SUPER1", "Fairway2026", "", "")  # usernames are case-insensitive

    def test_session_token_is_stored_hashed(self):
        _, token = A.login(self.cx, "super1", "Fairway2026")
        self.assertEqual(A.session_user(self.cx, token)["username"], "super1")
        self.assertFalse(self.cx.execute("select 1 from sessions where token=?", (token,)).fetchone())
        A.end_session(self.cx, token)
        self.assertIsNone(A.session_user(self.cx, token))

    def test_lockout_after_five_wrong_passwords(self):
        for _ in range(5):
            with self.assertRaises(ValueError):
                A.login(self.cx, "super1", "wrong")
        with self.assertRaises(ValueError) as e:
            A.login(self.cx, "super1", "Fairway2026")
        self.assertIn("Too many", str(e.exception))

    def test_course_access_is_per_member(self):
        A.add_member(self.cx, self.u["id"], "huron-hills", "superintendent", "")
        A.add_member(self.cx, self.u["id"], "um", "technician", "")
        self.assertEqual(A.role_in(self.cx, self.u["id"], "huron-hills"), "superintendent")
        self.assertEqual(A.role_in(self.cx, self.u["id"], "um"), "technician")
        self.assertIsNone(A.role_in(self.cx, self.u["id"], "pebble"))


if __name__ == "__main__":
    unittest.main()
