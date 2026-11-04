import pathlib
import sqlite3
import unittest

SQL = pathlib.Path(__file__).resolve().parents[1] / 'bot/cloudflare/aqsa-executor/aqsa_executor_006_tender_register_REVIEW_ONLY.sql'
class TenderRegisterSchemaTests(unittest.TestCase):
    def test_schema_and_company_compound_key(self):
        con = sqlite3.connect(':memory:')
        con.executescript(SQL.read_text())
        for company in ('c1','c2'):
            con.execute('INSERT INTO aqsa_tender_register(company_id,tender_id,title,updated_at) VALUES (?,?,?,?)',(company,'X1','test',123))
        self.assertEqual(con.execute('SELECT COUNT(*) FROM aqsa_tender_register').fetchone()[0],2)
        with self.assertRaises(sqlite3.IntegrityError):
            con.execute('INSERT INTO aqsa_tender_register(company_id,tender_id,title,updated_at) VALUES (?,?,?,?)',('c1','X1','duplicate',124))
        with self.assertRaises(sqlite3.IntegrityError):
            con.execute("INSERT INTO aqsa_tender_register(company_id,tender_id,stage,updated_at) VALUES ('c1','Y','published',123)")
        con.close()

if __name__ == '__main__':
    unittest.main()
