/**
 * STACK QUEUE — Isolated In-Memory MongoDB Query Playground (MQL Sandbox)
 *
 * Executes MongoDB Query Language (MQL) queries safely in an isolated Node VM
 * against a deep-cloned in-memory practice database.
 * NEVER touches production MongoDB, filesystem, network, or environment variables.
 */

const vm = require('vm');

function cloneDeep(val) {
  return JSON.parse(JSON.stringify(val));
}

function getByPath(obj, pathStr) {
  if (!obj || typeof obj !== 'object') return undefined;
  const parts = String(pathStr).split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}

function setByPath(obj, pathStr, val) {
  const parts = String(pathStr).split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = val;
}

function deleteByPath(obj, pathStr) {
  const parts = String(pathStr).split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') return;
    cur = cur[parts[i]];
  }
  delete cur[parts[parts.length - 1]];
}

function matchesFilter(doc, filter = {}) {
  if (!filter || Object.keys(filter).length === 0) return true;
  for (const [key, cond] of Object.entries(filter)) {
    if (key === '$and' && Array.isArray(cond)) {
      if (!cond.every(sub => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (key === '$or' && Array.isArray(cond)) {
      if (!cond.some(sub => matchesFilter(doc, sub))) return false;
      continue;
    }
    const val = getByPath(doc, key);
    if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof RegExp)) {
      const ops = Object.keys(cond);
      if (ops.some(k => k.startsWith('$'))) {
        for (const op of ops) {
          const target = cond[op];
          if (op === '$eq' && val !== target) return false;
          if (op === '$ne' && val === target) return false;
          if (op === '$gt' && !(val > target)) return false;
          if (op === '$gte' && !(val >= target)) return false;
          if (op === '$lt' && !(val < target)) return false;
          if (op === '$lte' && !(val <= target)) return false;
          if (op === '$in' && (!Array.isArray(target) || !target.includes(val))) return false;
          if (op === '$nin' && (Array.isArray(target) && target.includes(val))) return false;
          if (op === '$exists' && ((target && val === undefined) || (!target && val !== undefined))) return false;
          if (op === '$regex') {
            const re = target instanceof RegExp ? target : new RegExp(target, cond.$options || 'i');
            if (!re.test(String(val ?? ''))) return false;
          }
        }
        continue;
      }
    }
    if (cond instanceof RegExp) {
      if (!cond.test(String(val ?? ''))) return false;
    } else if (Array.isArray(val) && !Array.isArray(cond)) {
      if (!val.includes(cond)) return false;
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

function applyProjection(doc, proj) {
  if (!proj || Object.keys(proj).length === 0) return cloneDeep(doc);
  const keys = Object.keys(proj);
  const isInclude = keys.some(k => k !== '_id' && proj[k] === 1);
  if (isInclude) {
    const out = {};
    if (proj._id !== 0 && doc._id !== undefined) out._id = doc._id;
    for (const k of keys) {
      if (proj[k] === 1 && doc[k] !== undefined) out[k] = cloneDeep(doc[k]);
    }
    return out;
  }
  const out = cloneDeep(doc);
  for (const k of keys) {
    if (proj[k] === 0) delete out[k];
  }
  return out;
}

function applyUpdate(doc, update = {}) {
  const hasOp = Object.keys(update).some(k => k.startsWith('$'));
  if (!hasOp) return;
  if (update.$set) {
    for (const [k, v] of Object.entries(update.$set)) setByPath(doc, k, cloneDeep(v));
  }
  if (update.$unset) {
    for (const k of Object.keys(update.$unset)) deleteByPath(doc, k);
  }
  if (update.$inc) {
    for (const [k, v] of Object.entries(update.$inc)) {
      const cur = Number(getByPath(doc, k) || 0);
      setByPath(doc, k, cur + Number(v));
    }
  }
  if (update.$push) {
    for (const [k, v] of Object.entries(update.$push)) {
      const arr = getByPath(doc, k);
      if (Array.isArray(arr)) arr.push(cloneDeep(v));
      else setByPath(doc, k, [cloneDeep(v)]);
    }
  }
  if (update.$addToSet) {
    for (const [k, v] of Object.entries(update.$addToSet)) {
      const arr = getByPath(doc, k);
      if (Array.isArray(arr)) {
        if (!arr.some(item => JSON.stringify(item) === JSON.stringify(v))) arr.push(cloneDeep(v));
      } else setByPath(doc, k, [cloneDeep(v)]);
    }
  }
  if (update.$pull) {
    for (const [k, v] of Object.entries(update.$pull)) {
      const arr = getByPath(doc, k);
      if (Array.isArray(arr)) {
        setByPath(doc, k, arr.filter(item => JSON.stringify(item) !== JSON.stringify(v)));
      }
    }
  }
}

function createCursor(docs, proj) {
  let working = docs.map(d => applyProjection(d, proj));
  const cursor = {
    sort(spec = {}) {
      const entries = Object.entries(spec);
      working = [...working].sort((a, b) => {
        for (const [field, dir] of entries) {
          const va = getByPath(a, field);
          const vb = getByPath(b, field);
          if (va < vb) return dir >= 0 ? -1 : 1;
          if (va > vb) return dir >= 0 ? 1 : -1;
        }
        return 0;
      });
      return cursor;
    },
    skip(n = 0) {
      working = working.slice(Math.max(0, Number(n) || 0));
      return cursor;
    },
    limit(n = 50) {
      working = working.slice(0, Math.max(0, Number(n) || 0));
      return cursor;
    },
    count() {
      return working.length;
    },
    toArray() {
      return working;
    },
    toJSON() {
      return working;
    }
  };
  return cursor;
}

function runAggregate(docs, pipeline = []) {
  let current = cloneDeep(docs);
  for (const stage of pipeline) {
    if (stage.$match) {
      current = current.filter(d => matchesFilter(d, stage.$match));
    } else if (stage.$sort) {
      current = createCursor(current).sort(stage.$sort).toArray();
    } else if (stage.$limit !== undefined) {
      current = current.slice(0, Math.max(0, Number(stage.$limit) || 0));
    } else if (stage.$skip !== undefined) {
      current = current.slice(Math.max(0, Number(stage.$skip) || 0));
    } else if (stage.$project) {
      current = current.map(d => applyProjection(d, stage.$project));
    } else if (stage.$count) {
      current = [{ [stage.$count]: current.length }];
    } else if (stage.$unwind) {
      const field = String(stage.$unwind).replace(/^\$/, '');
      const unwound = [];
      for (const d of current) {
        const arr = getByPath(d, field);
        if (Array.isArray(arr)) {
          for (const item of arr) {
            const copy = cloneDeep(d);
            setByPath(copy, field, cloneDeep(item));
            unwound.push(copy);
          }
        }
      }
      current = unwound;
    } else if (stage.$group) {
      const { _id: groupExpr, ...accSpecs } = stage.$group;
      const groups = new Map();
      for (const doc of current) {
        const gKeyVal = groupExpr && typeof groupExpr === 'string' && groupExpr.startsWith('$')
          ? getByPath(doc, groupExpr.slice(1))
          : (groupExpr === null ? null : groupExpr);
        const mapKey = JSON.stringify(gKeyVal);
        if (!groups.has(mapKey)) groups.set(mapKey, { _id: gKeyVal, __docs: [] });
        groups.get(mapKey).__docs.push(doc);
      }
      const out = [];
      for (const grp of groups.values()) {
        const row = { _id: grp._id };
        for (const [field, expr] of Object.entries(accSpecs)) {
          if (expr.$sum !== undefined) {
            row[field] = grp.__docs.reduce((sum, d) => {
              if (typeof expr.$sum === 'number') return sum + expr.$sum;
              if (typeof expr.$sum === 'string' && expr.$sum.startsWith('$')) {
                return sum + (Number(getByPath(d, expr.$sum.slice(1))) || 0);
              }
              return sum;
            }, 0);
          } else if (expr.$avg !== undefined) {
            const fieldPath = String(expr.$avg).replace(/^\$/, '');
            const vals = grp.__docs.map(d => Number(getByPath(d, fieldPath))).filter(n => !Number.isNaN(n));
            row[field] = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
          } else if (expr.$min !== undefined) {
            const fieldPath = String(expr.$min).replace(/^\$/, '');
            const vals = grp.__docs.map(d => getByPath(d, fieldPath)).filter(v => v !== undefined);
            row[field] = vals.length ? vals.reduce((a, b) => (a < b ? a : b)) : null;
          } else if (expr.$max !== undefined) {
            const fieldPath = String(expr.$max).replace(/^\$/, '');
            const vals = grp.__docs.map(d => getByPath(d, fieldPath)).filter(v => v !== undefined);
            row[field] = vals.length ? vals.reduce((a, b) => (a > b ? a : b)) : null;
          } else if (expr.$count !== undefined) {
            row[field] = grp.__docs.length;
          }
        }
        out.push(row);
      }
      current = out;
    }
  }
  return current;
}

function createCollectionWrapper(store, colName) {
  if (!store[colName]) store[colName] = [];
  let nextId = store[colName].length + 1;

  return {
    find(filter = {}, proj = null) {
      const matched = store[colName].filter(d => matchesFilter(d, filter));
      return createCursor(matched, proj);
    },
    findOne(filter = {}, proj = null) {
      const found = store[colName].find(d => matchesFilter(d, filter));
      return found ? applyProjection(found, proj) : null;
    },
    countDocuments(filter = {}) {
      return store[colName].filter(d => matchesFilter(d, filter)).length;
    },
    insertOne(doc) {
      if (!doc || typeof doc !== 'object') throw new Error('insertOne requires a document object');
      const copy = cloneDeep(doc);
      if (copy._id === undefined) copy._id = nextId++;
      store[colName].push(copy);
      return { acknowledged: true, insertedId: copy._id };
    },
    insertMany(docs) {
      if (!Array.isArray(docs)) throw new Error('insertMany requires an array of documents');
      const insertedIds = [];
      for (const d of docs) {
        const copy = cloneDeep(d);
        if (copy._id === undefined) copy._id = nextId++;
        store[colName].push(copy);
        insertedIds.push(copy._id);
      }
      return { acknowledged: true, insertedCount: insertedIds.length, insertedIds };
    },
    updateOne(filter = {}, update = {}) {
      const target = store[colName].find(d => matchesFilter(d, filter));
      if (!target) return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
      applyUpdate(target, update);
      return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
    },
    updateMany(filter = {}, update = {}) {
      const targets = store[colName].filter(d => matchesFilter(d, filter));
      for (const t of targets) applyUpdate(t, update);
      return { acknowledged: true, matchedCount: targets.length, modifiedCount: targets.length };
    },
    deleteOne(filter = {}) {
      const idx = store[colName].findIndex(d => matchesFilter(d, filter));
      if (idx === -1) return { acknowledged: true, deletedCount: 0 };
      store[colName].splice(idx, 1);
      return { acknowledged: true, deletedCount: 1 };
    },
    deleteMany(filter = {}) {
      const before = store[colName].length;
      store[colName] = store[colName].filter(d => !matchesFilter(d, filter));
      return { acknowledged: true, deletedCount: before - store[colName].length };
    },
    aggregate(pipeline = []) {
      return runAggregate(store[colName], pipeline);
    }
  };
}

/**
 * Executes an MQL query in an isolated VM sandbox against a practice database.
 */
function executeMongoQuery({ query = '', practiceDatabase = {}, timeoutMs = 1000 }) {
  const start = Date.now();
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return { success: false, output: '', error: 'Empty MongoDB query.', executionTimeMs: 0 };
  }

  // Block dangerous JS globals/escapes
  if (/\b(require|process|global|globalThis|Buffer|eval|Function|import|fetch|http|fs|child_process)\b/.test(cleanQuery)) {
    return {
      success: false,
      output: '',
      error: 'Security Violation: Unauthorized Node/system identifier in query.',
      executionTimeMs: Date.now() - start
    };
  }

  const colName = practiceDatabase?.collectionName || 'items';
  const store = {
    [colName]: Array.isArray(practiceDatabase?.initialDocuments)
      ? cloneDeep(practiceDatabase.initialDocuments)
      : []
  };

  if (practiceDatabase?.collections && typeof practiceDatabase.collections === 'object') {
    for (const [k, v] of Object.entries(practiceDatabase.collections)) {
      if (Array.isArray(v)) store[k] = cloneDeep(v);
    }
  }

  const dbProxy = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'getCollectionNames') return () => Object.keys(store);
      return createCollectionWrapper(store, String(prop));
    }
  });

  const logs = [];
  const context = vm.createContext({
    db: dbProxy,
    print: (...args) => logs.push(args.map(a => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' '))
  });

  try {
    // Strip trailing semicolon so last expression evaluates as return value
    const normalizedScript = cleanQuery.replace(/;+\s*$/, '');
    const rawResult = vm.runInContext(normalizedScript, context, { timeout: timeoutMs });

    let finalValue = rawResult;
    if (finalValue && typeof finalValue.toArray === 'function') {
      finalValue = finalValue.toArray();
    }

    const outputStr = logs.length > 0
      ? logs.join('\n')
      : (finalValue !== undefined ? JSON.stringify(finalValue, null, 2) : JSON.stringify(store[colName], null, 2));

    return {
      success: true,
      output: outputStr,
      resultData: finalValue,
      collectionState: store[colName],
      error: null,
      executionTimeMs: Date.now() - start
    };
  } catch (err) {
    return {
      success: false,
      output: '',
      error: err.message || 'MongoDB query execution error.',
      executionTimeMs: Date.now() - start
    };
  }
}

/**
 * Evaluates a student MongoDB query against test cases.
 */
function evaluateMongoTestCases({ query = '', practiceDatabase = {}, testCases = [] }) {
  const casesToRun = (Array.isArray(testCases) && testCases.length > 0)
    ? testCases
    : [{ input: '', expectedOutput: practiceDatabase?.expectedOutput || '', isHidden: false }];

  const testResults = [];
  let passedTests = 0;

  for (let i = 0; i < casesToRun.length; i++) {
    const tc = casesToRun[i];
    let dbState = practiceDatabase;
    if (tc.input && tc.input.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(tc.input);
        if (parsed.initialDocuments) dbState = { ...practiceDatabase, ...parsed };
      } catch {}
    }

    const execRes = executeMongoQuery({ query, practiceDatabase: dbState });
    const expectedRaw = (tc.expectedOutput || '').trim();
    let passed = false;

    if (execRes.success) {
      if (!expectedRaw) {
        passed = true;
      } else {
        try {
          const expJson = JSON.parse(expectedRaw);
          const actJson = execRes.resultData !== undefined ? execRes.resultData : JSON.parse(execRes.output || 'null');
          passed = JSON.stringify(actJson) === JSON.stringify(expJson);
        } catch {
          const normAct = (execRes.output || '').replace(/\s+/g, ' ').trim();
          const normExp = expectedRaw.replace(/\s+/g, ' ').trim();
          passed = normAct === normExp;
        }
      }
    }

    if (passed) passedTests++;
    testResults.push({
      testCaseIndex: i + 1,
      isHidden: Boolean(tc.isHidden),
      passed,
      input: tc.isHidden ? 'Hidden Test Case' : (tc.input || `${dbState.collectionName || 'collection'} (${(dbState.initialDocuments || []).length} docs)`),
      expectedOutput: tc.isHidden ? 'Hidden' : expectedRaw,
      actualOutput: execRes.success ? execRes.output : '',
      error: execRes.error,
      executionTimeMs: execRes.executionTimeMs
    });
  }

  return {
    success: true,
    allPassed: passedTests === casesToRun.length && casesToRun.length > 0,
    passedTests,
    totalTests: casesToRun.length,
    testResults,
    output: testResults[0]?.actualOutput || '',
    error: testResults.find(r => r.error)?.error || null
  };
}

module.exports = {
  executeMongoQuery,
  evaluateMongoTestCases
};
