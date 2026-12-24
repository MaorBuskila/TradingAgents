// Local D1 subset backed by Node 24's actual SQLite engine. Never loads a binding.
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'

export const schema = readFileSync(new URL('../worker/v23/schema.sql', import.meta.url), 'utf8')

export function openD1(filename = ':memory:') {
  const raw = new DatabaseSync(filename, { enableForeignKeyConstraints: true })
  raw.exec(schema)
  function prepare(sql, values = []) {
    const statement = raw.prepare(sql)
    return {
      bind: (...args) => prepare(sql, args),
      async first() { return statement.get(...values) ?? null },
      async all() { return this.execute() },
      async run() { return this.execute() },
      execute() {
        const results = statement.all(...values)
        return { success: true, results, meta: { changes: raw.prepare('SELECT changes() AS n').get().n } }
      },
    }
  }
  return {
    raw, prepare, close() { raw.close() },
    async batch(statements) {
      raw.exec('BEGIN IMMEDIATE')
      try {
        const out = statements.map(s => s.execute())
        raw.exec('COMMIT')
        return out
      } catch (err) {
        raw.exec('ROLLBACK')
        throw err
      }
    },
  }
}
