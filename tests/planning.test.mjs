import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {compileFormula,defaultCycle,defaultFormula,dateKey,generateMonth,detecterBornesMois,tallyBadges} from "../assets/rotation.mjs";
import {encode,decode,replace,storageKey,rollbackKey} from "../assets/configuration.mjs";

const fixture = readFileSync(new URL("./fixtures/config-v1.json",import.meta.url),"utf8");
const sample = () => JSON.parse(fixture).data;

test("formules historiques affichées et opérations autorisées",()=>{
  const formules=[...readFileSync(new URL("../index.html",import.meta.url),"utf8").matchAll(/<code>(1 \+ \(depart[^<]+)<\/code>/g)].map(m=>m[1]);
  assert.equal(formules.length,13);
  for (let i=0;i<formules.length;i++) {
    const nbPersonnes=i+3, depart=1, seqService=34, vars={nbPersonnes,depart,seqService};
    // Trusted, literal documentation formulas used only as the old calculation oracle in tests.
    assert.equal(compileFormula(formules[i])(vars),Function("nbPersonnes","depart","seqService","return "+formules[i])(nbPersonnes,depart,seqService));
  }
  assert.equal(compileFormula("Math.floor(-2 / 3) + 5 * (2 + 1) % 4")({}),2);
  for (const f of ["alert(1)","Math.random()", "depart + 1 2","1; 2","1".repeat(513)]) assert.throws(()=>compileFormula(f));
});

test("passage d’année, continuité des services, rangs et historique d’équipe",()=>{
  const seq=["D","off","N"], positions={Alice:{depart:0},Bob:{depart:1},Chris:{depart:2}};
  const dec=generateMonth("2026-12-30",0,seq,0,defaultFormula,["Alice","Bob","Chris"],positions);
  const jan=generateMonth("2027-01-01",2,seq,1,defaultFormula,["Alice","Bob"],positions);
  assert.deepEqual(dec.map(r=>[dateKey(r.date),r.service,r.seqService]),[["2026-12-30","D",0],["2026-12-31","off",-1]]);
  assert.deepEqual([dateKey(jan[0].date),jan[0].service,jan[0].seqService,jan[0].badges.Alice],["2027-01-01","N",1,2]);
  assert.equal(Object.keys(jan[0].badges).length,2);
  assert.equal(detecterBornesMois([...dec,...jan]).length,2);
  const changes={}, expected={"2026-12-30":3,"2027-01-01":2};
  const rows=[dec[0],jan[0]];
  const stats=tallyBadges(rows,seq,changes,3,(row)=>row.date.getMonth()===11?3:2,key=>expected[key]);
  assert.equal(stats.byService[3].D,1); // badges historiques conservés malgré l’équipe réduite
  assert.equal(stats.byService[2].N,1);
});

test("format durable : export, lecture, dates locales et dictionnaires sûrs",()=>{
  const data=sample();
  const raw=encode(data);
  const parsed=decode(fixture);
  assert.deepEqual(decode(raw),parsed);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed)),data);
  assert.equal(Object.getPrototypeOf(parsed.absences),null);
  assert.equal(dateKey(new Date(parsed.donnees[0].date+"T00:00:00")),"2026-12-30");
});

test("import invalide intact ; import valide conserve un retour arrière",()=>{
  const before=encode(sample());
  const map=new Map([[storageKey,before]]);
  const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
  for (const raw of ["{}", "null", "[1]", "{x}", encode({...sample(),dateDebut:"2026-02-30"}),encode({...sample(),prenoms:[null]}),encode({...sample(),algo:"Math.random()"}),encode({...sample(),absences:{Alice:{"2026-12-30":"oui"}}}),before.replace('"version":1','"version":2')]) {
    assert.throws(()=>replace(storage,raw));
    assert.equal(map.size,1);
    assert.equal(map.get(storageKey),before);
  }
  const after=encode({...sample(),titre:"Import"});
  replace(storage,after);
  assert.equal(decode(map.get(storageKey)).titre,"Import");
  assert.equal(map.get(rollbackKey),before);
  assert.throws(()=>replace({getItem:storage.getItem,setItem:()=>{throw Error("quota");}},before),/quota/);
  assert.equal(decode(map.get(storageKey)).titre,"Import");
});
