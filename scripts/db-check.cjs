// Veritabani baglantisini test eder: node scripts/db-check.cjs
require("dotenv").config();
const { Client } = require("pg");
for (const k of ["DATABASE_URL", "DIRECT_URL"]) {
  const u = new URL(process.env[k]);
  const c = new Client({ connectionString: process.env[k] });
  c.connect()
    .then(() => c.query("select 1"))
    .then(() => console.log(k, u.host, "OK"))
    .catch((e) => console.log(k, u.host, "HATA", e.message))
    .finally(() => c.end());
}
