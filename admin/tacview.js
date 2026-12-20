/* ==========================================================
   FLYING DONKEYS — LETTORE TACVIEW (portale admin)

   Legge un file Tacview (.zip.acmi o .txt.acmi) direttamente nel
   browser, senza caricarlo da nessuna parte, e ricava per ogni
   pilota le stesse statistiche dello script FDStats.lua del
   server. Il risultato ha lo stesso formato dei file .json di
   FDStats, così il portale lo importa allo stesso modo.

   I Tacview registrati da DCS contengono solo le posizioni degli
   oggetti nel tempo (niente eventi "decollato" o "distrutto"),
   quindi tutto viene dedotto:
     - in volo / a terra: quota dal suolo (AGL) e velocità;
       sul ponte di una nave: vicino alla nave e a bassa quota
     - kill: quando un'arma esplode, chi è vicino viene segnato
       come "colpito da" chi l'ha lanciata (l'oggetto più vicino
       al punto di lancio); se poco dopo sparisce, la kill va a
       quel tiratore
     - eiezioni: paracadutista comparso vicino a un aereo
     - rifornimenti: aereo rimasto a pochi metri da un tanker
       (contatto); contatti vicini nel tempo = un rifornimento
   Sono stime: possono sfuggire o sbagliare alcune kill.

   Esposto come oggetto globale FDTacview:
     FDTacview.parseFile(file, onProgress) -> Promise<dati FDStats>
     FDTacview.createParser()               -> uso a righe (test)
   ========================================================== */

const FDTacview = (() => {

  const M_PER_DEG_LAT = 110574;

  /* Soglie (secondi, metri, m/s) */
  const STATE_HOLD = 3;          // durata minima per cambiare stato volo/terra
  const AIR_AGL = 10;            // sopra questa AGL si è in volo
  const GROUND_AGL = 4;          // sotto questa AGL (e lenti) si è a terra
  const GROUND_SPEED = 40;       // velocità massima "a terra"
  const DECK_RADIUS = 250;       // distanza dal centro nave per essere sul ponte
  const DECK_MAX_ALT = 45;       // quota massima (MSL) sul ponte
  const SHOOTER_RADIUS = 250;    // distanza arma-tiratore al lancio
  const HIT_RADIUS = { missile: 80, rocket: 40, bomb: 60, shell: 25 };
  const HIT_MEMORY_AIR = 240;    // un aereo colpito può cadere minuti dopo
  const HIT_MEMORY_GROUND = 30;
  const EJECT_NEAR_RADIUS = 200;   // aereo ancora presente, vicinissimo
  const EJECT_LATE_RADIUS = 4000;  // aereo sparito da poco: il paracadute
  const EJECT_LATE_SECONDS = 20;   // compare qualche secondo dopo, più in là
  const CRASH_MAX_AGL = 50;        // sparito sotto questa quota: schianto
  const AAR_CONTACT_DISTANCE = 35; // entro questa distanza dal tanker...
  const AAR_CONTACT_HOLD = 5;      // ...per almeno 5 s = contatto
  const AAR_RELEASE_DISTANCE = 50; // oltre questa distanza = sganciato
  const AAR_NEW_REFUEL_GAP = 300;  // 5 minuti senza contatti = nuovo rifornimento

  /* Tanker riconosciuti dal tipo DCS */
  const TANKER_NAME = /^(KC-?135|KC135MPRS|KC-?130|KC-?10|IL-78|S-3B Tanker|A-6E.*Tanker|MQ-25)/i;


  /* ---------- Tipi di oggetto ---------- */

  function categoryOf(type) {
    if (!type) return '';
    if (type.includes('Parachutist')) return 'parachutist';
    if (type.startsWith('Air+FixedWing')) return 'air';
    if (type.startsWith('Air+Rotorcraft')) return 'heli';
    if (type.startsWith('Weapon+Missile')) return 'missile';
    if (type.startsWith('Weapon+Rocket')) return 'rocket';
    if (type.startsWith('Weapon+Bomb')) return 'bomb';
    if (type.startsWith('Weapon')) return 'missile';
    if (type.startsWith('Projectile')) return 'shell';
    if (type.startsWith('Sea+')) return 'ship';
    if (type.startsWith('Ground+Static+Aerodrome')) return '';
    if (type.startsWith('Ground+Static')) return 'structure';
    if (type.startsWith('Ground+')) return 'ground';
    return '';
  }

  const isWeapon = cat => cat === 'missile' || cat === 'rocket' || cat === 'bomb' || cat === 'shell';
  const isFlying = cat => cat === 'air' || cat === 'heli';
  const isTarget = cat => isFlying(cat) || cat === 'ground' || cat === 'ship' || cat === 'structure';


  /* Divide "a=1,b=x\,y" sulle virgole non precedute da "\" */
  function splitProps(text) {
    const parts = [];
    let current = '';

    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '\\' && i + 1 < text.length) {
        current += text[i + 1];
        i++;
      } else if (c === ',') {
        parts.push(current);
        current = '';
      } else {
        current += c;
      }
    }

    parts.push(current);
    return parts;
  }


  function createParser() {

    const header = { title: '', recordingTime: '', referenceTime: '' };
    let refLat = 0;
    let refLon = 0;
    let cosLat = 1;
    let time = 0;

    const objects = new Map();      // id -> oggetto vivo
    const ships = new Set();        // navi vive (per i ponti)
    const players = new Map();      // nome pilota -> statistiche
    const recentlyRemovedAir = [];  // aerei appena spariti (per le eiezioni)


    /* ---------- Statistiche per pilota ---------- */

    function playerRecord(name) {
      let rec = players.get(name);
      if (!rec) {
        rec = {
          ucid: 'tacview:' + name,
          name,
          aircraft: {},
          sorties: 0,
          takeoffs: 0,
          landings: 0,
          traps: 0,
          kills: { air: 0, heli: 0, ground: 0, ship: 0, structure: 0, other: 0 },
          pvp: 0,
          deaths: 0,
          ejections: 0,
          crashes: 0,
          friendlyFire: 0,
          teamKills: 0,
          refuels: 0,
          refuelContacts: 0,
          refuelSeconds: 0
        };
        players.set(name, rec);
      }
      return rec;
    }


    /* ---------- Posizioni ---------- */

    function toMeters(lon, lat) {
      return { x: lon * M_PER_DEG_LAT * cosLat, y: lat * M_PER_DEG_LAT };
    }

    function horizontalDistance(a, b) {
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      return Math.sqrt(dx * dx + dy * dy);
    }

    function distance3d(a, b) {
      const dz = (a.alt || 0) - (b.alt || 0);
      const h = horizontalDistance(a, b);
      return Math.sqrt(h * h + dz * dz);
    }

    function updatePosition(obj, value) {
      const f = value.split('|');
      const lon = f[0] !== '' && f[0] !== undefined ? Number(f[0]) : obj.lon;
      const lat = f[1] !== '' && f[1] !== undefined ? Number(f[1]) : obj.lat;
      const alt = f[2] !== '' && f[2] !== undefined ? Number(f[2]) : obj.alt;

      if (lon === undefined || lat === undefined) return;

      const p = toMeters(lon, lat);

      if (obj.posTime !== undefined && time > obj.posTime) {
        obj.speed = Math.hypot(p.x - obj.x, p.y - obj.y) / (time - obj.posTime);
      }

      obj.lon = lon;
      obj.lat = lat;
      obj.alt = alt;
      obj.x = p.x;
      obj.y = p.y;
      obj.posTime = time;
    }


    /* ---------- Volo / terra / ponte ---------- */

    function onDeck(obj) {
      if (obj.alt === undefined || obj.alt > DECK_MAX_ALT) return false;
      for (const ship of ships) {
        if (ship.x !== undefined && horizontalDistance(obj, ship) < DECK_RADIUS) return true;
      }
      return false;
    }

    function looksGrounded(obj) {
      const slow = (obj.speed || 0) < GROUND_SPEED;
      if (onDeck(obj)) return slow;
      if (obj.agl === undefined) return slow && (obj.speed || 0) < 5;
      return obj.agl < GROUND_AGL && slow;
    }

    function looksAirborne(obj) {
      if (onDeck(obj)) return false;
      if (obj.agl === undefined) return (obj.speed || 0) > 60;
      return obj.agl > AIR_AGL;
    }

    function startFlight(obj, at) {
      obj.airborne = true;
      obj.flightStart = at;
      if (obj.pilot) playerRecord(obj.pilot).sorties++;
    }

    function endFlight(obj, at) {
      if (!obj.airborne) return;
      obj.airborne = false;

      if (!obj.pilot) return;
      const seconds = at - obj.flightStart;
      if (seconds <= 0) return;

      const rec = playerRecord(obj.pilot);
      const type = obj.name || 'Sconosciuto';
      rec.aircraft[type] = (rec.aircraft[type] || 0) + seconds;
    }

    function updateFlightState(obj) {
      if (obj.posTime === undefined) return;

      /* Primo campione: in volo (air start) o a terra */
      if (obj.airborne === undefined) {
        obj.airborne = false;
        if (looksAirborne(obj)) startFlight(obj, time);
        return;
      }

      const wantsChange = obj.airborne ? looksGrounded(obj) : looksAirborne(obj);

      if (!wantsChange) {
        obj.changeSince = undefined;
        return;
      }

      if (obj.changeSince === undefined) {
        obj.changeSince = time;
        return;
      }

      if (time - obj.changeSince < STATE_HOLD) return;

      const at = obj.changeSince;
      obj.changeSince = undefined;

      if (obj.airborne) {
        endFlight(obj, at);
        if (obj.pilot) {
          const rec = playerRecord(obj.pilot);
          rec.landings++;
          if (onDeck(obj)) rec.traps++;
        }
      } else {
        startFlight(obj, at);
        if (obj.pilot) playerRecord(obj.pilot).takeoffs++;
      }
    }


    /* ---------- Rifornimento in volo ---------- */

    const tankers = new Set();

    function updateRefuel(obj) {
      if (!obj.pilot || tankers.has(obj) || !obj.airborne || obj.x === undefined) return;

      let nearest = Infinity;
      for (const tanker of tankers) {
        if (tanker.x === undefined) continue;
        nearest = Math.min(nearest, distance3d(obj, tanker));
      }

      const a = obj.aar || (obj.aar = { connected: false, closeSince: undefined, lastStop: -Infinity });

      if (!a.connected) {
        if (nearest > AAR_CONTACT_DISTANCE) {
          a.closeSince = undefined;
          return;
        }
        if (a.closeSince === undefined) a.closeSince = time;
        if (time - a.closeSince < AAR_CONTACT_HOLD) return;

        a.connected = true;
        const rec = playerRecord(obj.pilot);
        rec.refuelContacts++;
        if (a.closeSince - a.lastStop > AAR_NEW_REFUEL_GAP) rec.refuels++;
        return;
      }

      if (nearest > AAR_RELEASE_DISTANCE) {
        a.connected = false;
        a.lastStop = time;
        playerRecord(obj.pilot).refuelSeconds += time - a.closeSince;
        a.closeSince = undefined;
      }
    }

    function closeRefuel(obj) {
      if (obj.aar && obj.aar.connected && obj.pilot) {
        playerRecord(obj.pilot).refuelSeconds += time - obj.aar.closeSince;
        obj.aar.connected = false;
      }
    }


    /* ---------- Armi e colpi ---------- */

    function findShooter(weapon) {
      let best = null;
      let bestDistance = SHOOTER_RADIUS;

      for (const obj of objects.values()) {
        if (obj === weapon || !isTarget(obj.cat) || obj.x === undefined) continue;
        if (obj.spawnTime === time && obj.cat !== 'air' && obj.cat !== 'heli') continue;
        const d = distance3d(obj, weapon);
        if (d < bestDistance) {
          bestDistance = d;
          best = obj;
        }
      }

      return best;
    }

    function weaponImpact(weapon) {
      if (!weapon.shooter || weapon.x === undefined) return;

      const radius = HIT_RADIUS[weapon.cat] || 40;

      for (const obj of objects.values()) {
        if (obj === weapon.shooter || !isTarget(obj.cat) || obj.x === undefined) continue;
        if (distance3d(obj, weapon) < radius) {
          obj.lastHit = { shooter: weapon.shooter, time };
        }
      }
    }


    /* ---------- Rimozione di un oggetto (distrutto o sparito) ---------- */

    function removeObject(obj) {
      objects.delete(obj.id);
      ships.delete(obj);
      tankers.delete(obj);
      closeRefuel(obj);

      if (isWeapon(obj.cat)) {
        weaponImpact(obj);
        return;
      }

      if (!isTarget(obj.cat)) return;

      const wasAirborne = isFlying(obj.cat) && obj.airborne;
      const memory = isFlying(obj.cat) ? HIT_MEMORY_AIR : HIT_MEMORY_GROUND;
      const hit = obj.lastHit && time - obj.lastHit.time <= memory ? obj.lastHit : null;

      /* Un aereo che sparisce a terra senza essere colpito ha solo
         lasciato lo slot: non è una perdita */
      const destroyed = isFlying(obj.cat) ? (wasAirborne || !!hit) : true;

      if (isFlying(obj.cat)) {
        endFlight(obj, time);
        recentlyRemovedAir.push({ obj, time });
      }

      if (!destroyed) return;

      if (hit && hit.shooter.pilot) {
        const rec = playerRecord(hit.shooter.pilot);
        if (hit.shooter.coalition && hit.shooter.coalition === obj.coalition) {
          rec.teamKills++;
        } else {
          rec.kills[obj.cat] = (rec.kills[obj.cat] || 0) + 1;
          if (obj.pilot && isFlying(obj.cat) && obj.pilot.includes('|')) {
            // nome con separatore tipo "Callsign | Nome": quasi sempre un giocatore
            rec.pvp++;
          }
        }
      }

      /* Perdita: colpito da un nemico, oppure sparito in quota
         (abbattuto da qualcosa che non si riesce ad attribuire);
         sparito vicino al suolo senza colpi = schianto */
      if (isFlying(obj.cat) && obj.pilot) {
        const rec = playerRecord(obj.pilot);
        const enemyHit = hit && hit.shooter.coalition !== obj.coalition;
        const lowAltitude = obj.agl !== undefined && obj.agl < CRASH_MAX_AGL;

        if (enemyHit || (wasAirborne && !lowAltitude)) rec.deaths++;
        else if (wasAirborne) rec.crashes++;
      }
    }


    /* ---------- Eiezioni ---------- */

    function nearest(candidates, point, maxDistance) {
      let best = null;
      let bestDistance = maxDistance;

      for (const obj of candidates) {
        if (obj.x === undefined || obj.ejected) continue;
        const d = distance3d(obj, point);
        if (d < bestDistance) {
          bestDistance = d;
          best = obj;
        }
      }

      return best;
    }

    /* In DCS il paracadute compare di solito qualche secondo dopo che
       l'aereo è sparito: prima si cerca fra gli aerei appena persi,
       poi fra quelli ancora presenti a pochi metri */
    function parachuteSpawned(para) {
      const lost = recentlyRemovedAir
        .filter(r => time - r.time <= EJECT_LATE_SECONDS)
        .map(r => r.obj);

      const alive = [...objects.values()].filter(o => isFlying(o.cat));

      const best =
        nearest(lost, para, EJECT_LATE_RADIUS) ||
        nearest(alive, para, EJECT_NEAR_RADIUS);

      /* Più seggiolini (pilota + WSO) = una sola eiezione */
      if (best && best.pilot && !best.ejected) {
        best.ejected = true;
        playerRecord(best.pilot).ejections++;
      }
    }


    /* ---------- Righe del file ---------- */

    function handleGlobal(props) {
      for (const prop of props) {
        const eq = prop.indexOf('=');
        if (eq === -1) continue;
        const key = prop.slice(0, eq);
        const value = prop.slice(eq + 1);

        if (key === 'Title') header.title = value;
        else if (key === 'RecordingTime') header.recordingTime = value;
        else if (key === 'ReferenceTime') header.referenceTime = value;
        else if (key === 'ReferenceLatitude') {
          refLat = Number(value) || 0;
          cosLat = Math.cos(refLat * Math.PI / 180);
        } else if (key === 'ReferenceLongitude') refLon = Number(value) || 0;
      }
    }

    function handleObject(id, props) {
      let obj = objects.get(id);
      const isNew = !obj;

      if (isNew) {
        obj = { id, spawnTime: time };
        objects.set(id, obj);
      }

      let position = null;

      for (const prop of props) {
        const eq = prop.indexOf('=');
        if (eq === -1) continue;
        const key = prop.slice(0, eq);
        const value = prop.slice(eq + 1);

        switch (key) {
          case 'T': position = value; break;
          case 'Type': obj.type = value; obj.cat = categoryOf(value); break;
          case 'Name': obj.name = value; break;
          case 'Pilot': obj.pilot = value.trim(); break;
          case 'Coalition': obj.coalition = value; break;
          case 'AGL': obj.agl = Number(value); break;
        }
      }

      if (position !== null) updatePosition(obj, position);

      if (isNew) {
        if (obj.cat === 'ship') ships.add(obj);
        if (isFlying(obj.cat) && TANKER_NAME.test(obj.name || '')) tankers.add(obj);
        if (isWeapon(obj.cat)) obj.shooter = findShooter(obj);
        if (obj.cat === 'parachutist') parachuteSpawned(obj);
      }

      if (isFlying(obj.cat)) {
        updateFlightState(obj);
        if (tankers.size) updateRefuel(obj);
      }
    }

    function line(raw) {
      const text = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
      if (!text) return;

      const first = text.charCodeAt(0);

      if (first === 35) { // "#"
        time = Number(text.slice(1)) || time;
        while (recentlyRemovedAir.length && time - recentlyRemovedAir[0].time > EJECT_LATE_SECONDS) {
          recentlyRemovedAir.shift();
        }
        return;
      }

      if (first === 45) { // "-"
        const obj = objects.get(text.slice(1));
        if (obj) removeObject(obj);
        return;
      }

      const comma = text.indexOf(',');
      if (comma === -1) return; // FileType=..., FileVersion=...

      const id = text.slice(0, comma);
      const props = splitProps(text.slice(comma + 1));

      if (id === '0') handleGlobal(props);
      else handleObject(id, props);
    }

    function finish() {
      for (const obj of objects.values()) {
        if (isFlying(obj.cat)) {
          endFlight(obj, time);
          closeRefuel(obj);
        }
      }

      const recorded = header.recordingTime ? new Date(header.recordingTime) : new Date();
      const pad = n => String(n).padStart(2, '0');
      const localDate = `${recorded.getFullYear()}-${pad(recorded.getMonth() + 1)}-${pad(recorded.getDate())}`;
      const localTime = `${pad(recorded.getHours())}:${pad(recorded.getMinutes())}:${pad(recorded.getSeconds())}`;
      const safeTitle = (header.title || 'Missione').replace(/[^\w-]+/g, '_').slice(0, 60);

      const playersList = [...players.values()].filter(rec =>
        rec.sorties || rec.takeoffs || rec.landings || rec.deaths || rec.crashes || rec.refuelContacts ||
        Object.values(rec.kills).some(Boolean)
      );

      return {
        format: 'fd-stats',
        version: 1,
        source: 'tacview',
        /* Stessa missione registrata da due piloti -> stesso ID */
        missionId: `tacview_${localDate}_${safeTitle}`,
        mission: header.title || 'Missione Tacview',
        theatre: '',
        start: `${localDate} ${localTime}`,
        durationSeconds: Math.round(time),
        complete: true,
        players: playersList
      };
    }

    return { line, finish };
  }


  /* ---------- Lettura del file (zip o testo), a flusso ---------- */

  async function readZipEntry(file) {
    const tailSize = Math.min(file.size, 65557);
    const tail = new DataView(await file.slice(file.size - tailSize).arrayBuffer());

    let eocd = -1;
    for (let i = tailSize - 22; i >= 0; i--) {
      if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd === -1) throw new Error('archivio zip non valido');

    const cdOffset = tail.getUint32(eocd + 16, true);
    const cd = new DataView(await file.slice(cdOffset, cdOffset + 46).arrayBuffer());
    if (cd.getUint32(0, true) !== 0x02014b50) throw new Error('archivio zip non valido');

    const method = cd.getUint16(10, true);
    const compressedSize = cd.getUint32(20, true);
    const localOffset = cd.getUint32(42, true);

    const local = new DataView(await file.slice(localOffset, localOffset + 30).arrayBuffer());
    const dataStart = localOffset + 30 + local.getUint16(26, true) + local.getUint16(28, true);

    const raw = file.slice(dataStart, dataStart + compressedSize);

    if (method !== 0 && method !== 8) throw new Error('compressione zip non supportata');
    if (method === 8 && typeof DecompressionStream === 'undefined') {
      throw new Error('browser troppo vecchio per leggere i Tacview compressi');
    }

    raw.compressed = method === 8;
    return { raw, size: compressedSize };
  }

  async function parseFile(file, onProgress) {
    const magic = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    const isZip = magic[0] === 0x50 && magic[1] === 0x4b;

    /* L'avanzamento si misura sui byte letti dal file (compressi
       nel caso dello zip), prima della decompressione */
    let source;
    let total;

    if (isZip) {
      const entry = await readZipEntry(file);
      source = entry.raw;
      total = entry.size;
    } else {
      source = file;
      total = file.size;
    }

    let read = 0;
    let byteStream = source.stream().pipeThrough(new TransformStream({
      transform(chunk, controller) {
        read += chunk.byteLength;
        if (onProgress) onProgress(Math.min(1, read / total));
        controller.enqueue(chunk);
      }
    }));

    if (isZip && source.compressed) {
      byteStream = byteStream.pipeThrough(new DecompressionStream('deflate-raw'));
    }

    const parser = createParser();
    const reader = byteStream.pipeThrough(new TextDecoderStream('utf-8')).getReader();

    let rest = '';
    let firstChunk = true;

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;

      let chunk = rest + value;
      if (firstChunk) {
        chunk = chunk.replace(/^\uFEFF/, '');
        firstChunk = false;
        if (!chunk.startsWith('FileType=text/acmi')) {
          throw new Error('non è un file Tacview');
        }
      }

      const lines = chunk.split('\n');
      rest = lines.pop();
      for (const l of lines) parser.line(l);
    }

    if (rest) parser.line(rest);
    if (onProgress) onProgress(1);

    return parser.finish();
  }

  return { parseFile, createParser };
})();

if (typeof module !== 'undefined') module.exports = FDTacview;
