// A stand-in for lib/server/supabase-admin.ts: an in-memory public.setup_signals and auth users.
// Supports exactly the query shapes the track-record route and the tier lookup use.
// Tokens are "tok:<user id>". Test code fills the data through globalThis.__fakeDb.

const db = (globalThis.__fakeDb ??= { setup_signals: [], users: new Map() });

class Query {
  constructor(table) {
    this.table = table;
    this.rows = [...(db[table] ?? [])];
    this.mode = "select";
    this.sorts = [];
    this.lim = Infinity;
    this.from = 0;
  }
  select() {
    return this;
  }
  // upsert(rows, { onConflict: "id", ignoreDuplicates: true }): inserts the new ids, returns them.
  upsert(rows, { ignoreDuplicates = false } = {}) {
    const table = (db[this.table] ??= []);
    const inserted = [];
    for (const r of rows) {
      if (table.some((x) => x.id === r.id)) {
        if (!ignoreDuplicates) throw new Error("fake supabase: upsert without ignoreDuplicates");
        continue;
      }
      const stored = { recorded_at: new Date().toISOString(), ...structuredClone(r) };
      table.push(stored);
      inserted.push(stored);
    }
    this.rows = inserted;
    this.mode = "write";
    return this;
  }
  // update(values).eq(...)...: applied when awaited, to the rows matching every filter.
  update(values) {
    this.mode = "update";
    this.values = values;
    return this;
  }
  order(col, { ascending = true } = {}) {
    this.sorts.push([col, ascending]);
    return this;
  }
  limit(n) {
    this.lim = n;
    return this;
  }
  range(a, b) {
    this.from = a;
    this.lim = b - a + 1;
    return this;
  }
  eq(col, v) {
    this.rows = this.rows.filter((r) => r[col] === v);
    return this;
  }
  in(col, vs) {
    this.rows = this.rows.filter((r) => vs.includes(r[col]));
    return this;
  }
  gte(col, v) {
    this.rows = this.rows.filter((r) => Date.parse(r[col]) >= Date.parse(v));
    return this;
  }
  lt(col, v) {
    this.rows = this.rows.filter((r) => Date.parse(r[col]) < Date.parse(v));
    return this;
  }
  // Only the cursor filter the route builds: triggered_at.lt."T",and(triggered_at.eq."T",id.lt."ID")
  or(expr) {
    const m = expr.match(/^triggered_at\.lt\."([^"]+)",and\(triggered_at\.eq\."([^"]+)",id\.lt\."([^"]+)"\)$/);
    if (!m) throw new Error(`fake supabase: unsupported or() ${expr}`);
    const t = Date.parse(m[1]);
    this.rows = this.rows.filter((r) => Date.parse(r.triggered_at) < t || (Date.parse(r.triggered_at) === t && r.id < m[3]));
    return this;
  }
  then(resolve, reject) {
    if (this.mode === "update") {
      // The same rule as the database trigger (supabase/setup-signals.sql): only an open setup's outcome may change.
      const allowed = new Set(["outcome", "resolved_at", "r_multiple"]);
      const bad = Object.keys(this.values).find((k) => !allowed.has(k));
      if (this.table === "setup_signals" && (bad || this.rows.some((r) => r.outcome !== "open"))) {
        return Promise.resolve({ data: null, error: { code: "P0001", message: `guard: ${bad ?? "closed row"}` } }).then(resolve, reject);
      }
      for (const r of this.rows) Object.assign(r, this.values);
      return Promise.resolve({ data: null, error: null }).then(resolve, reject);
    }
    let rows = this.rows;
    for (const [col, asc] of [...this.sorts].reverse()) {
      rows = [...rows].sort((a, b) => {
        const x = col.endsWith("_at") ? Date.parse(a[col]) : a[col];
        const y = col.endsWith("_at") ? Date.parse(b[col]) : b[col];
        return (x < y ? -1 : x > y ? 1 : 0) * (asc ? 1 : -1);
      });
    }
    rows = rows.slice(this.from, this.from + this.lim).map((r) => ({ ...r }));
    return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
  }
}

const admin = {
  from: (table) => new Query(table),
  auth: {
    // A live session check: the token's user, if it exists and isn't marked signed out.
    getUser: async (token) => {
      const id = /^tok:(.+)$/.exec(token ?? "")?.[1];
      const user = id ? db.users.get(id) : null;
      return user && !user.signedOut ? { data: { user }, error: null } : { data: { user: null }, error: { status: 401, message: "invalid token" } };
    },
    admin: {
      listUsers: async () => ({ data: { users: [...db.users.values()], total: db.users.size }, error: null }),
      updateUserById: async (id, attrs) => {
        const user = db.users.get(id);
        if (!user) return { data: { user: null }, error: { message: "not found" } };
        Object.assign(user, attrs);
        return { data: { user }, error: null };
      },
      getUserById: async (id) => {
        const user = db.users.get(id);
        return user ? { data: { user }, error: null } : { data: { user: null }, error: { status: 404, message: "not found" } };
      },
    },
  },
};

export const getSupabaseAdmin = () => admin;

export async function verifyRequestUser(request) {
  const token = (request.headers.get("authorization") ?? "").match(/^Bearer\s+tok:(.+)$/i)?.[1];
  return token && db.users.has(token) ? { id: token, email: db.users.get(token).email ?? null } : null;
}
