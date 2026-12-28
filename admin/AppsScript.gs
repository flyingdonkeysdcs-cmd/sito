/* ==========================================================
   FLYING DONKEYS — PORTALE ADMIN
   Backend Google Apps Script

   Questo file NON viene eseguito dal sito: va copiato ed
   eseguito dentro al foglio Google (Estensioni > Apps Script).
   Vedi admin/ISTRUZIONI.md per i passaggi di installazione.

   Gestisce, con un unico endpoint "app web":
     - Roster piloti (foglio "Statistiche")
     - Foto e coordinate piloti (foglio "FotoPiloti")
     - Regole medagliere (foglio "RegoleMedaglie")
     - Mission Log (foglio "AAR")
     - Eventi calendario (stessi calendari del sito)
     - Social: didascalie e pubblicazione Facebook/Instagram

   Sicurezza: una password condivisa, salvata come "Proprietà
   dello script" (mai nel codice, mai su GitHub). Ogni richiesta
   del portale deve includerla; senza password corretta nessuna
   lettura o scrittura viene eseguita.
   ========================================================== */

const SHEET_NAMES = {
  roster: 'Statistiche',
  pilotPhotos: 'FotoPiloti',
  medalRules: 'RegoleMedaglie',
  missions: 'AAR',
  flights: 'VoliDCS',
  pilotUcids: 'PilotiUCID',
  serverUploads: 'VoliServer',
  medalAnnouncements: 'MedaglieAnnunciate'
};

/* Stessi calendari letti da api/calendar-events.js sul sito */
const CALENDARS = [
  { name: 'Flying Donkeys', id: '910d7da6fd44cf9672d6f950c3056f3cf87b33512e902113d9fe82e836adf404@group.calendar.google.com' },
  { name: 'Flying Donkeys Events', id: 'flyingdonkeysdcs@gmail.com' },
  { name: 'JATF', id: '609e54e597d66d5d7ba5605cdde4840b0218a70d2118bcc89b735094d6ff62ba@group.calendar.google.com' }
];


/* ----------------------------------------------------------
   PUNTO D'INGRESSO
   ---------------------------------------------------------- */

function doPost(e) {
  let body;

  try {
    body = JSON.parse(e.postData.contents);
  } catch (error) {
    return jsonResponse({ error: 'Richiesta non valida.' });
  }

  const action = body.action;
  const password = body.password;
  const payload = body.payload || {};

  /* Invio automatico dal server DCS: usa un suo codice (non la password
     del portale) e può solo caricare statistiche di volo */
  if (action === 'uploadServerStats') {
    if (!checkUploadToken(body.token)) return jsonResponse({ error: 'Codice di invio errato.' });

    try {
      const result = uploadServerStats(payload);
      try { announceNewMedals(); } catch (error) { console.error('Annunci medaglie: ' + error); }
      return jsonResponse({ ok: true, data: result });
    } catch (error) {
      return jsonResponse({ error: String(error.message || error) });
    }
  }

  if (!checkPassword(password)) {
    return jsonResponse({ error: 'Password errata.' });
  }

  try {
    const result = routeAction(action, payload);

    /* Dopo le modifiche che possono far guadagnare medaglie:
       annuncio su Discord (un errore qui non blocca il salvataggio) */
    if (MEDAL_CHECK_ACTIONS.includes(action)) {
      try {
        announceNewMedals();
      } catch (error) {
        console.error('Annunci medaglie: ' + error);
      }
    }

    return jsonResponse({ ok: true, data: result });

  } catch (error) {
    return jsonResponse({ error: String(error.message || error) });
  }
}


function routeAction(action, payload) {
  switch (action) {

    case 'getRoster':        return getSheetAsObjects(SHEET_NAMES.roster);
    case 'saveRosterPilot':  return saveRowByKey(SHEET_NAMES.roster, 0, payload);
    case 'deleteRosterPilot': return deleteRosterPilot(payload);

    case 'getPilotPhotos':       return getPilotPhotos();
    case 'savePilotPhoto':       return savePilotPhoto(payload);

    case 'getMedalRules':        return getMedalRules();
    case 'saveMedalGroup':       return saveMedalGroup(payload);

    case 'getMissions':          return getMissions();
    case 'saveMission':          return saveMission(payload);

    case 'getEvents':            return getEvents();
    case 'saveEvent':            return saveEvent(payload);
    case 'deleteEvent':          return deleteEvent(payload);

    case 'uploadImage':          return uploadImageToGithub(payload);

    case 'recordAttendance':     return recordAttendance(payload);

    case 'getFlightStats':       return getFlightStats();
    case 'importFlightStats':    return importFlightStats(payload);
    case 'deleteFlightMission':  return deleteFlightMission(payload);
    case 'getServerUpload':      return getServerUpload(payload);
    case 'ignoreServerPlayers':  return ignoreServerPlayers(payload);

    case 'getSocial':                return getSocialOverview();
    case 'saveSocialCaption':        return saveSocialCaption(payload);
    case 'saveSocialDefaultCaption': return saveSocialDefaultCaption(payload);
    case 'publishSocialNow':         return publishSocialNow();
    case 'saveSocialSchedule':       return saveSocialSchedule(payload);
    case 'saveSocialQueue':          return saveSocialQueue(payload);

    default:
      throw new Error('Azione sconosciuta: ' + action);
  }
}


function checkUploadToken(token) {
  const expected = PropertiesService.getScriptProperties().getProperty('STATS_UPLOAD_TOKEN');
  return !!expected && expected.length >= 20 && token === expected;
}


function checkPassword(password) {
  const expected = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD');
  return !!expected && password === expected;
}


function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}


/* ----------------------------------------------------------
   UTILITY GENERICHE FOGLIO
   ---------------------------------------------------------- */

function getSheet(name) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error('Foglio non trovato: ' + name);
  return sheet;
}


/*
 * Alcune celle sono di tipo nativo (data, checkbox) e getValues()
 * le restituisce come oggetto Date o booleano JS, non come testo.
 * Il sito legge pero' sempre tutto come stringa (CSV pubblico), con
 * le date in formato gg/mm/aaaa e i booleani come "TRUE"/"FALSE":
 * qui uniformiamo la lettura allo stesso formato, cosi' il portale
 * mostra e riscrive gli stessi valori che il sito si aspetta.
 */
function formatCellValue(value) {
  if (value instanceof Date) {
    const hasTime = value.getHours() || value.getMinutes() || value.getSeconds();
    return Utilities.formatDate(
      value,
      Session.getScriptTimeZone(),
      hasTime ? 'dd/MM/yyyy HH:mm' : 'dd/MM/yyyy'
    );
  }

  if (typeof value === 'boolean') {
    return value ? 'TRUE' : 'FALSE';
  }

  return value;
}


/*
 * Legge un intero foglio e lo restituisce come { headers, rows }
 * dove ogni riga e' un oggetto { nomeColonna: valore }.
 * Usato per Roster e Mission Log, i cui fogli hanno intestazioni
 * "vere" e possono crescere di colonne nel tempo.
 */
function getSheetAsObjects(sheetName) {
  const sheet = getSheet(sheetName);
  const values = sheet.getDataRange().getValues();

  const headers = values[0].map(h => String(h || '').trim());

  const rows = values.slice(1)
    .filter(row => row.some(cell => String(cell || '').trim() !== ''))
    .map((row, index) => {
      const obj = { _row: index + 2 }; // riga reale nel foglio (per debug)

      headers.forEach((header, i) => {
        if (header) obj[header] = formatCellValue(row[i]);
      });

      return obj;
    });

  return { headers: headers.filter(Boolean), rows };
}


/*
 * Aggiorna la riga la cui colonna "keyColumnIndex" combacia con
 * payload.key (confronto case-insensitive), scrivendo i valori
 * in payload.values per nome di colonna. Se non trova la riga
 * (o payload.key e' vuoto) ne aggiunge una nuova in fondo.
 * Restituisce { created: bool }.
 */
function saveRowByKey(sheetName, keyColumnIndex, payload) {
  const sheet = getSheet(sheetName);
  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(h => String(h || '').trim());

  const newValues = payload.values || {};
  const key = String(payload.key || '').trim().toLowerCase();

  let targetRow = -1;

  if (key) {
    for (let r = 1; r < values.length; r++) {
      if (String(values[r][keyColumnIndex] || '').trim().toLowerCase() === key) {
        targetRow = r + 1; // 1-indexed per getRange
        break;
      }
    }
  }

  if (targetRow === -1) {
    // Nuova riga: scrive solo una volta alla fine, colonna per colonna
    const rowArray = headers.map(header => newValues[header] ?? '');
    sheet.appendRow(rowArray);
    return { created: true };
  }

  headers.forEach((header, i) => {
    if (Object.prototype.hasOwnProperty.call(newValues, header)) {
      sheet.getRange(targetRow, i + 1).setValue(newValues[header]);
    }
  });

  return { created: false };
}


/*
 * Elimina un pilota dal Roster (Statistiche).
 *
 * Attenzione: la colonna "Pilota" nel foglio FotoPiloti e' generata
 * da una formula collegata a questo foglio (vedi savePilotPhoto piu'
 * sotto), ma le colonne Foto/Coordinate sono valori fissi per riga.
 * Eliminare una riga da Statistiche fa scorrere verso l'alto tutti i
 * nomi sottostanti (anche in FotoPiloti, via formula), ma SENZA
 * questo resync le foto/coordinate degli altri piloti resterebbero
 * ferme nella vecchia riga, disallineandosi dal nome giusto di una
 * posizione. Per questo si salva prima una mappa nome -> foto/
 * coordinate, si elimina la riga, e poi si riscrivono foto/coordinate
 * nelle righe giuste in base ai nomi aggiornati.
 */
function deleteRosterPilot(payload) {
  const key = String(payload.key || '').trim();
  if (!key) throw new Error('Nessun pilota specificato.');

  const photosByName = {};
  getPilotPhotos().rows.forEach(row => {
    photosByName[row.pilota.trim().toLowerCase()] = {
      fotoProfilo: row.fotoProfilo,
      fotoHeader: row.fotoHeader,
      coordinate: row.coordinate
    };
  });

  const rosterSheet = getSheet(SHEET_NAMES.roster);
  const rosterValues = rosterSheet.getDataRange().getValues();
  const keyLower = key.toLowerCase();

  let targetRow = -1;
  for (let r = 1; r < rosterValues.length; r++) {
    if (String(rosterValues[r][0] || '').trim().toLowerCase() === keyLower) {
      targetRow = r + 1;
      break;
    }
  }
  if (targetRow === -1) throw new Error('Pilota non trovato nel Roster: ' + key);

  rosterSheet.deleteRow(targetRow);
  SpreadsheetApp.flush();

  const photoSheet = getSheet(SHEET_NAMES.pilotPhotos);
  const photoValues = photoSheet.getDataRange().getValues();

  for (let r = 1; r < photoValues.length; r++) {
    const name = String(photoValues[r][0] || '').trim().toLowerCase();
    if (!name) continue;

    const data = photosByName[name] || { fotoProfilo: '', fotoHeader: '', coordinate: '' };
    photoSheet.getRange(r + 1, 2, 1, 3).setValues([[
      data.fotoProfilo || '',
      data.fotoHeader || '',
      data.coordinate || ''
    ]]);
  }

  return { deleted: true };
}


/* ----------------------------------------------------------
   FOTO PILOTI
   Colonne fisse: A nome, B FotoProfilo, C FotoHeader,
   D coordinate "lat,lng" (colonna senza intestazione nel foglio).
   ---------------------------------------------------------- */

function getPilotPhotos() {
  const sheet = getSheet(SHEET_NAMES.pilotPhotos);
  const values = sheet.getDataRange().getValues();

  const rows = values.slice(1)
    .filter(row => String(row[0] || '').trim() !== '')
    .map((row, index) => ({
      _row: index + 2,
      pilota: formatCellValue(row[0]),
      fotoProfilo: formatCellValue(row[1]) || '',
      fotoHeader: formatCellValue(row[2]) || '',
      coordinate: formatCellValue(row[3]) || ''
    }));

  return { rows };
}


function savePilotPhoto(payload) {
  const sheet = getSheet(SHEET_NAMES.pilotPhotos);
  const values = sheet.getDataRange().getValues();

  const key = String(payload.key || '').trim().toLowerCase();
  const v = payload.values || {};

  let targetRow = -1;

  for (let r = 1; r < values.length; r++) {
    if (String(values[r][0] || '').trim().toLowerCase() === key) {
      targetRow = r + 1;
      break;
    }
  }

  if (targetRow === -1) {
    throw new Error(
      'Pilota "' + payload.key + '" non trovato in FotoPiloti. La colonna ' +
      'Pilota qui e\' generata automaticamente da una formula collegata al ' +
      'Roster (Statistiche): aggiungi prima il pilota nel Roster, poi la riga ' +
      'comparira\' qui automaticamente e potrai aggiungere foto/coordinate.'
    );
  }

  /* Scrive SOLO le colonne B,C,D (FotoProfilo, FotoHeader, coordinate).
     La colonna A (Pilota) e' generata da una formula che rispecchia il
     foglio Statistiche: scriverci sopra direttamente rompe l'intervallo
     "versato" dalla formula per TUTTE le righe sottostanti. */
  sheet.getRange(targetRow, 2, 1, 3).setValues([[
    v.fotoProfilo || '',
    v.fotoHeader || '',
    v.coordinate || ''
  ]]);

  return { created: false };
}


/* ----------------------------------------------------------
   REGOLE MEDAGLIERE
   Una riga per ogni livello (nastrino). Colonne fisse
   (posizione, non nome intestazione):
   A codice, B statistica, C tipo, D valore/soglia,
   E (immagine incorporata, non gestita), F immagine nastrino,
   G descrizione, H immagine medaglia, I titolo,
   J (lettera colonna, non gestita), K regolamento,
   L ritirata ("SI" = tolta dal medagliere, i dati restano),
   M immagine targhetta (solo per i tipi _TARGA).

   Il suffisso del tipo dice dove compare sulla divisa: nessuno =
   nastrino, _TARGA = targhetta sul taschino destro, _WINGS =
   brevetto, _BADGE = abilitazione velivolo.

   Il portale mostra insieme le righe con la stessa statistica e
   lo stesso tipo (es. le missioni di una campagna): medaglia,
   titolo e regolamento si inseriscono una volta sola e qui
   vengono ripetuti su ogni riga, così il sito legge il foglio
   come prima.
   ---------------------------------------------------------- */

const MEDAL_RULE_HEADERS = ['Regolamento', 'Ritirata', 'Immagine targhetta']; // da K in poi
const MEDAL_RULE_COLUMNS = 10 + MEDAL_RULE_HEADERS.length;

function getMedalRules() {
  const sheet = getSheet(SHEET_NAMES.medalRules);
  const values = sheet.getDataRange().getValues();

  const rows = values
    .map((row, index) => ({
      _row: index + 1, // riga reale nel foglio
      medaglia: formatCellValue(row[0]),
      statistica: formatCellValue(row[1]),
      tipo: formatCellValue(row[2]),
      valore: formatCellValue(row[3]),
      immagineNastrino: formatCellValue(row[5]) || '',
      descrizione: formatCellValue(row[6]) || '',
      immagineDettaglio: formatCellValue(row[7]) || '',
      titolo: formatCellValue(row[8]) || '',
      regolamento: formatCellValue(row[10]) || '',
      ritirata: medalIsRetired(row[11]),
      immagineTarga: formatCellValue(row[12]) || ''
    }))
    .slice(1)
    .filter(row => String(row.medaglia || '').trim() !== '');

  /* Il portale salva solo se lo script conosce tutte le colonne:
     aumentare la versione quando se ne aggiungono */
  return { rows, versione: 2 };
}


/*
 * Salva in un colpo solo tutti i livelli di una medaglia.
 *
 * payload: {
 *   statistica, tipo, titolo, immagineDettaglio, regolamento,
 *   ritirata: bool           tolta dal medagliere
 *   creaColonna: bool        crea la colonna nel Roster se manca
 *   livelli: [{ _row, codiceOriginale, codice, valore,
 *               immagineNastrino, immagineTarga, descrizione,
 *               titolo, immagineDettaglio }]   (gli ultimi due solo
 *                            se diversi da quelli in comune)
 *   eliminati: [{ _row, codiceOriginale }]
 * }
 */
function saveMedalGroup(payload) {
  const text = value => String(value === undefined || value === null ? '' : value).trim();

  const statistica = text(payload.statistica);
  const tipo = text(payload.tipo).toUpperCase();
  const levels = payload.livelli || [];
  const removed = payload.eliminati || [];

  if (!levels.length && !removed.length) throw new Error('Nessun livello da salvare.');
  if (levels.length && (!statistica || !tipo)) throw new Error('Mancano la statistica o il tipo.');

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Un altro salvataggio è in corso: riprova tra poco.');

  try {
    const sheet = getSheet(SHEET_NAMES.medalRules);
    const before = sheet.getDataRange().getDisplayValues();
    const existing = levels.filter(level => level._row);
    const added = levels.filter(level => !level._row);

    /* --- Controlli, prima di scrivere qualsiasi cosa --- */

    /* Il foglio deve essere ancora come l'ha letto il portale */
    existing.concat(removed).forEach(level => {
      const row = before[level._row - 1];
      if (!row || level._row < 2 || medalNormalize(row[0]) !== medalNormalize(level.codiceOriginale)) {
        throw new Error('Il foglio RegoleMedaglie è cambiato nel frattempo: premi "Ricarica" e riprova.');
      }
    });

    const touchedRows = existing.concat(removed).map(level => Number(level._row));
    const otherCodes = new Set(
      before
        .filter((row, index) => index > 0 && !touchedRows.includes(index + 1))
        .map(row => medalNormalize(row[0]))
    );
    const seen = new Set();

    levels.forEach(level => {
      const code = medalNormalize(level.codice);
      if (!code) throw new Error('Un livello è senza codice.');
      if (seen.has(code)) throw new Error('Codice ripetuto: ' + level.codice);
      seen.add(code);

      const isNew = code !== medalNormalize(level.codiceOriginale);
      if (isNew && otherCodes.has(code)) throw new Error('Codice già usato da un\'altra medaglia: ' + level.codice);
    });

    /* Chi ha ora quali livelli di questa medaglia (solo se esiste già):
       serve a non annunciare i cambi dovuti alle regole */
    const newCodes = {}; // codice attuale -> codice dopo il salvataggio
    existing.forEach(level => { newCodes[medalNormalize(level.codiceOriginale)] = medalNormalize(level.codice); });
    removed.forEach(level => { newCodes[medalNormalize(level.codiceOriginale)] = ''; });

    const heldBefore = touchedRows.length
      ? new Set(computeAllMedals()
          .filter(item => medalNormalize(item.rule.med) in newCodes)
          .map(item => medalNormalize(item.pilota) + '|' + medalNormalize(item.rule.med)))
      : null;

    /* --- Scrittura --- */

    let columnCreated = false;
    if (levels.length && payload.creaColonna) {
      columnCreated = ensureRosterMedalColumn(statistica, tipo);
    }

    if (sheet.getMaxColumns() < MEDAL_RULE_COLUMNS) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), MEDAL_RULE_COLUMNS - sheet.getMaxColumns());
    }
    MEDAL_RULE_HEADERS.forEach((header, index) => {
      const cell = sheet.getRange(1, 11 + index);
      if (!text(cell.getValue())) cell.setValue(header);
    });

    const writeLevel = (rowNumber, level) => {
      sheet.getRange(rowNumber, 1, 1, 4).setValues([[
        text(level.codice), statistica, tipo, text(level.valore)
      ]]);
      sheet.getRange(rowNumber, 6, 1, 4).setValues([[
        text(level.immagineNastrino),
        text(level.descrizione),
        text(level.immagineDettaglio) || text(payload.immagineDettaglio),
        text(level.titolo) || text(payload.titolo)
      ]]);
      sheet.getRange(rowNumber, 11, 1, 3).setValues([[
        text(payload.regolamento),
        payload.ritirata ? 'SI' : '',
        text(level.immagineTarga)
      ]]);
    };

    existing.forEach(level => writeLevel(Number(level._row), level));

    /* Dal basso verso l'alto, così i numeri di riga restano validi */
    removed.map(level => Number(level._row))
      .sort((a, b) => b - a)
      .forEach(rowNumber => sheet.deleteRow(rowNumber));

    /* Livelli nuovi: subito sotto gli altri dello stesso evento,
       oppure in fondo al foglio */
    if (added.length) {
      SpreadsheetApp.flush();
      const current = sheet.getDataRange().getDisplayValues();
      let anchor = 1;
      let last = 1;

      current.forEach((row, index) => {
        if (index === 0 || !text(row[0])) return;
        last = index + 1;
        if (medalNormalize(row[1]) === medalNormalize(statistica) && text(row[2]).toUpperCase() === tipo) {
          anchor = index + 1;
        }
      });
      if (anchor === 1) anchor = last;

      sheet.insertRowsAfter(anchor, added.length);
      added.forEach((level, index) => writeLevel(anchor + 1 + index, level));
    }

    SpreadsheetApp.flush();

    if (heldBefore && levels.length && !payload.ritirata) {
      syncAnnouncementsAfterRuleChange(levels, newCodes, heldBefore);
    }

    return { salvati: levels.length, eliminati: removed.length, colonnaCreata: columnCreated };

  } finally {
    lock.releaseLock();
  }
}


/* Aggiunge al Roster la colonna di una nuova medaglia, dopo l'ultima
   con intestazione: contatore a 0 oppure casella di spunta.
   Restituisce false se la colonna esiste già. */
function ensureRosterMedalColumn(name, tipo) {
  const sheet = getSheet(SHEET_NAMES.roster);
  const values = sheet.getDataRange().getDisplayValues();
  const headers = values[0].map(h => String(h || '').trim());

  if (headers.some(h => medalNormalize(h) === medalNormalize(name))) return false;

  let index = headers.reduce((last, header, i) => (header ? i : last), 0) + 1;
  while (index < headers.length && values.some(row => String(row[index] || '').trim() !== '')) index++;

  const column = index + 1;
  if (column > sheet.getMaxColumns()) sheet.insertColumnAfter(sheet.getMaxColumns());

  const rowCount = values.length;
  sheet.getRange(1, column - 1, rowCount, 1)
    .copyTo(sheet.getRange(1, column, rowCount, 1), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  sheet.getRange(1, column).setValue(name);

  const isCheckbox = tipo.includes('BOOL');
  const isCounter = tipo.includes('NUM');

  if (isCheckbox || isCounter) {
    values.forEach((row, i) => {
      if (i === 0 || !String(row[0] || '').trim()) return;
      const cell = sheet.getRange(i + 1, column);
      if (isCheckbox) cell.insertCheckboxes();
      cell.setValue(isCheckbox ? false : 0);
    });
  }

  SpreadsheetApp.flush();
  return true;
}


/*
 * Dopo una modifica alle regole di una medaglia già esistente
 * allinea il foglio MedaglieAnnunciate, senza scrivere su Discord:
 *   - i livelli che un pilota ha ora solo perché è cambiata la regola
 *     vengono registrati come già annunciati;
 *   - i livelli a soglia più alta di quello che ha ora vengono tolti
 *     dal registro, così l'annuncio esce quando li raggiunge davvero.
 * Le medaglie che aspettavano già l'annuncio restano in attesa.
 */
function syncAnnouncementsAfterRuleChange(levels, newCodes, heldBefore) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.medalAnnouncements);
  if (!sheet) return;

  const codes = new Set(levels.map(level => medalNormalize(level.codice)));
  const now = computeAllMedals().filter(item => codes.has(medalNormalize(item.rule.med)));

  /* Soglie dei livelli numerici e livello attuale di ogni pilota */
  const thresholds = {};
  readMedalRulesForAnnouncements().forEach(rule => {
    const code = medalNormalize(rule.med);
    if (codes.has(code) && rule.tipo.includes('NUM')) thresholds[code] = medalNumber(rule.valore);
  });
  const reached = {};
  now.forEach(item => {
    const code = medalNormalize(item.rule.med);
    if (code in thresholds) reached[medalNormalize(item.pilota)] = thresholds[code];
  });

  const rows = sheet.getDataRange().getDisplayValues();
  const known = new Set();
  const obsolete = [];

  rows.forEach((row, index) => {
    if (index === 0) return;
    const pilot = medalNormalize(row[0]);
    const code = medalNormalize(row[1]);
    if (code in thresholds && thresholds[code] > (reached[pilot] || 0)) obsolete.push(index + 1);
    else known.add(pilot + '|' + code);
  });

  /* Livelli già posseduti prima, con il codice eventualmente cambiato */
  const waiting = new Set();
  const knownBefore = new Set(rows.slice(1).map(row => medalNormalize(row[0]) + '|' + medalNormalize(row[1])));
  heldBefore.forEach(key => {
    const cut = key.lastIndexOf('|');
    const code = newCodes[key.slice(cut + 1)];
    if (code && !knownBefore.has(key)) waiting.add(key.slice(0, cut) + '|' + code);
  });

  obsolete.reverse().forEach(rowNumber => sheet.deleteRow(rowNumber));

  now.forEach(item => {
    const key = medalNormalize(item.pilota) + '|' + medalNormalize(item.rule.med);
    if (known.has(key) || waiting.has(key)) return;
    sheet.appendRow([item.pilota, item.rule.med, item.rule.titolo, 'regola modificata']);
  });
}


/* ----------------------------------------------------------
   MISSION LOG (AAR)
   Identificato per numero di riga (_row), non per nome: non
   esiste una chiave naturale univoca (data+titolo potrebbero
   ripetersi).
   ---------------------------------------------------------- */

function getMissions() {
  return getSheetAsObjects(SHEET_NAMES.missions);
}


function saveMission(payload) {
  const sheet = getSheet(SHEET_NAMES.missions);
  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(h => String(h || '').trim());

  const v = payload.values || {};
  const row = payload.row; // numero di riga reale (1-indexed), null se nuova

  const rowArray = headers.map(header => v[header] ?? '');

  if (!row) {
    sheet.appendRow(rowArray);
    return { created: true };
  }

  sheet.getRange(row, 1, 1, headers.length).setValues([rowArray]);
  return { created: false };
}


/* ----------------------------------------------------------
   CALENDARIO EVENTI
   ---------------------------------------------------------- */

function getEvents() {
  const now = new Date();
  const until = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 120); // 120 giorni avanti

  const events = [];

  CALENDARS.forEach(cal => {
    try {
      const calendar = CalendarApp.getCalendarById(cal.id);
      if (!calendar) return;

      calendar.getEvents(now, until).forEach(event => {
        events.push({
          calendarName: cal.name,
          id: event.getId(),
          title: event.getTitle(),
          description: event.getDescription(),
          start: event.getStartTime().toISOString(),
          end: event.getEndTime().toISOString()
        });
      });

    } catch (error) {
      // Un calendario non accessibile non blocca gli altri
      events.push({
        calendarName: cal.name,
        error: String(error.message || error)
      });
    }
  });

  events.sort((a, b) => new Date(a.start || 0) - new Date(b.start || 0));

  return { events };
}


function saveEvent(payload) {
  const calInfo = CALENDARS.find(c => c.name === payload.calendarName);
  if (!calInfo) throw new Error('Calendario sconosciuto: ' + payload.calendarName);

  const calendar = CalendarApp.getCalendarById(calInfo.id);
  if (!calendar) throw new Error('Calendario non accessibile: ' + calInfo.name);

  const start = new Date(payload.start);
  const end = new Date(payload.end || payload.start);

  if (payload.id) {
    const event = calendar.getEventById(payload.id);
    if (!event) throw new Error('Evento non trovato.');

    event.setTitle(payload.title || event.getTitle());
    event.setDescription(payload.description || '');
    event.setTime(start, end);

    return { created: false, id: event.getId() };
  }

  const newEvent = calendar.createEvent(
    payload.title || 'Evento Flying Donkeys',
    start,
    end,
    { description: payload.description || '' }
  );

  return { created: true, id: newEvent.getId() };
}


function deleteEvent(payload) {
  const calInfo = CALENDARS.find(c => c.name === payload.calendarName);
  if (!calInfo) throw new Error('Calendario sconosciuto: ' + payload.calendarName);

  const calendar = CalendarApp.getCalendarById(calInfo.id);
  if (!calendar) throw new Error('Calendario non accessibile: ' + calInfo.name);

  const event = calendar.getEventById(payload.id);
  if (!event) throw new Error('Evento non trovato.');

  event.deleteEvent();

  return { deleted: true };
}


/* ----------------------------------------------------------
   PRESENZE (incrementa un contatore attività + "Ultima attività")
   ---------------------------------------------------------- */

function recordAttendance(payload) {
  const activityColumn = payload.activityColumn;
  const date = payload.date; // stringa gg/mm/aaaa, già formattata dal portale
  const pilots = payload.pilots || [];

  if (!activityColumn) throw new Error('Tipo di attività non specificato.');
  if (!pilots.length) throw new Error('Nessun pilota selezionato.');

  const sheet = getSheet(SHEET_NAMES.roster);
  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(h => String(h || '').trim());

  const activityIndex = headers.indexOf(activityColumn);
  if (activityIndex === -1) throw new Error('Colonna attività sconosciuta: ' + activityColumn);

  const lastActivityIndex = headers.findIndex(h => h.trim().toLowerCase() === 'ultima attività');

  const updated = [];
  const notFound = [];

  pilots.forEach(pilotName => {
    const rowIndex = values.findIndex((row, i) =>
      i > 0 && String(row[0]).trim().toLowerCase() === String(pilotName).trim().toLowerCase()
    );

    if (rowIndex === -1) {
      notFound.push(pilotName);
      return;
    }

    const currentValue = Number(String(values[rowIndex][activityIndex] || '0').trim()) || 0;
    sheet.getRange(rowIndex + 1, activityIndex + 1).setValue(currentValue + 1);

    if (lastActivityIndex !== -1) {
      sheet.getRange(rowIndex + 1, lastActivityIndex + 1).setValue(date);
    }

    updated.push(pilotName);
  });

  return { updated, notFound };
}


/* ----------------------------------------------------------
   STATISTICHE DI VOLO (file .json dello script FDStats.lua)

   Foglio "VoliDCS": una riga per pilota e per missione. Il sito
   (pilota.js) somma le righe del pilota. Reimportare la stessa
   missione sostituisce le sue righe, senza contarla due volte.

   Foglio "PilotiUCID": abbina l'UCID dell'account DCS al nome
   del roster, cosi' il portale riconosce il pilota anche se in
   gioco cambia nome. Entrambi i fogli vengono creati da soli
   al primo utilizzo.
   ---------------------------------------------------------- */

const FLIGHT_HEADERS = [
  'MissionID', 'Data', 'Missione', 'Teatro', 'Pilota', 'Nome in gioco',
  'Sortite', 'Ore di volo', 'Decolli', 'Atterraggi', 'Appontaggi',
  'Kill aerei', 'Kill elicotteri', 'Kill terra', 'Kill navi',
  'Kill strutture', 'Kill PvP', 'Morti', 'Eiezioni', 'Schianti',
  'Fuoco amico', 'Velivoli', 'Fonte',
  'Rifornimenti in volo', 'Contatti tanker', 'Minuti al tanker'
];

const UCID_HEADERS = ['UCID', 'Pilota', 'Ultimo nome in gioco', 'Aggiornato'];

/* Colonne salvate come testo (niente conversione automatica in data/numero) */
const FLIGHT_TEXT_COLUMNS = ['MissionID', 'Data', 'Velivoli', 'Fonte'];


function ensureSheetWithHeaders(name, headers) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = spreadsheet.getSheetByName(name);

  if (!sheet) {
    sheet = spreadsheet.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    return sheet;
  }

  /* Colonne aggiunte in versioni successive (es. "Fonte"): in fondo */
  const lastColumn = Math.max(sheet.getLastColumn(), 1);
  const existing = sheet.getRange(1, 1, 1, lastColumn).getValues()[0]
    .map(h => String(h || '').trim());
  const missing = headers.filter(h => !existing.includes(h));

  if (missing.length) {
    const used = existing.filter(Boolean).length;
    sheet.getRange(1, used + 1, 1, missing.length).setValues([missing]).setFontWeight('bold');
  }

  return sheet;
}


function getFlightStats() {
  ensureSheetWithHeaders(SHEET_NAMES.flights, FLIGHT_HEADERS);
  ensureSheetWithHeaders(SHEET_NAMES.pilotUcids, UCID_HEADERS);

  const flights = getSheetAsObjects(SHEET_NAMES.flights).rows;
  const links = getSheetAsObjects(SHEET_NAMES.pilotUcids).rows;

  const byMission = {};

  flights.forEach(row => {
    const id = String(row.MissionID || '').trim();
    if (!id) return;

    if (!byMission[id]) {
      byMission[id] = {
        missionId: id,
        data: row.Data,
        missione: row.Missione,
        teatro: row.Teatro,
        fonte: row.Fonte || 'Server FD',
        piloti: 0,
        ore: 0
      };
    }

    byMission[id].piloti++;
    byMission[id].ore += Number(String(row['Ore di volo'] || '0').replace(',', '.')) || 0;
  });

  const missions = Object.values(byMission)
    .sort((a, b) => String(b.missionId).localeCompare(String(a.missionId)));

  return {
    missions,
    pending: getPendingServerUploads(links),
    links: links.map(row => ({
      ucid: String(row.UCID || '').trim(),
      pilota: String(row.Pilota || '').trim(),
      nome: String(row['Ultimo nome in gioco'] || '').trim()
    })).filter(link => link.ucid && link.pilota)
  };
}


/* Riscrive il foglio VoliDCS tenendo solo le righe per cui keep() e' vero */
function rewriteFlightRows(sheet, keep, extraRows) {
  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(h => String(h || '').trim());
  const idIndex = headers.indexOf('MissionID');

  if (idIndex === -1) throw new Error('Colonna MissionID mancante nel foglio ' + SHEET_NAMES.flights);

  const oldRows = values.slice(1);
  const kept = oldRows.filter(row => keep(String(row[idIndex] || '').trim()));
  const removed = oldRows.length - kept.length;

  const newRows = (extraRows || []).map(obj => headers.map(header => obj[header] ?? ''));
  const allRows = kept.concat(newRows);

  if (oldRows.length) {
    sheet.getRange(2, 1, oldRows.length, headers.length).clearContent();
  }

  if (allRows.length) {
    FLIGHT_TEXT_COLUMNS.forEach(name => {
      const col = headers.indexOf(name);
      if (col !== -1) sheet.getRange(2, col + 1, allRows.length, 1).setNumberFormat('@');
    });

    sheet.getRange(2, 1, allRows.length, headers.length).setValues(allRows);
  }

  return removed;
}


function importFlightStats(payload) {
  const missionId = String(payload.missionId || '').trim();
  const rows = payload.rows || [];

  if (!missionId) throw new Error('Missione senza ID.');
  if (!rows.length) throw new Error('Nessun pilota da importare.');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const sheet = ensureSheetWithHeaders(SHEET_NAMES.flights, FLIGHT_HEADERS);

    const newRows = rows.map(row => ({
      'MissionID': missionId,
      'Data': String(payload.data || ''),
      'Missione': String(payload.missione || ''),
      'Teatro': String(payload.teatro || ''),
      'Pilota': String(row.pilota || ''),
      'Nome in gioco': String(row.nome || ''),
      'Sortite': Number(row.sortite) || 0,
      'Ore di volo': Number(row.ore) || 0,
      'Decolli': Number(row.decolli) || 0,
      'Atterraggi': Number(row.atterraggi) || 0,
      'Appontaggi': Number(row.appontaggi) || 0,
      'Kill aerei': Number(row.killAerei) || 0,
      'Kill elicotteri': Number(row.killElicotteri) || 0,
      'Kill terra': Number(row.killTerra) || 0,
      'Kill navi': Number(row.killNavi) || 0,
      'Kill strutture': Number(row.killStrutture) || 0,
      'Kill PvP': Number(row.killPvp) || 0,
      'Morti': Number(row.morti) || 0,
      'Eiezioni': Number(row.eiezioni) || 0,
      'Schianti': Number(row.schianti) || 0,
      'Fuoco amico': Number(row.fuocoAmico) || 0,
      'Velivoli': String(row.velivoli || ''),
      'Fonte': String(payload.fonte || 'Server FD'),
      'Rifornimenti in volo': Number(row.rifornimenti) || 0,
      'Contatti tanker': Number(row.contattiTanker) || 0,
      'Minuti al tanker': Number(row.minutiTanker) || 0
    }));

    const replaced = rewriteFlightRows(sheet, id => id !== missionId, newRows);

    saveUcidLinks(rows);

    /* Missione arrivata dal server: chi è rimasto senza abbinamento
       viene considerato un ospite e non viene più segnalato */
    if (payload.fromServerUpload) markServerUploadHandled(missionId);

    return { imported: newRows.length, replaced };

  } finally {
    lock.releaseLock();
  }
}


function saveUcidLinks(rows) {
  const sheet = ensureSheetWithHeaders(SHEET_NAMES.pilotUcids, UCID_HEADERS);
  const values = sheet.getDataRange().getValues();
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy');

  rows.forEach(row => {
    const ucid = String(row.ucid || '').trim();
    const pilota = String(row.pilota || '').trim();
    if (!ucid || !pilota) return;

    const record = [ucid, pilota, String(row.nome || ''), today];
    const index = values.findIndex((v, i) => i > 0 && String(v[0] || '').trim() === ucid);

    if (index === -1) {
      sheet.appendRow(record);
      values.push(record);
    } else {
      sheet.getRange(index + 1, 1, 1, record.length).setValues([record]);
      values[index] = record;
    }
  });
}


function deleteFlightMission(payload) {
  const missionId = String(payload.missionId || '').trim();
  if (!missionId) throw new Error('Nessuna missione specificata.');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const sheet = ensureSheetWithHeaders(SHEET_NAMES.flights, FLIGHT_HEADERS);
    const removed = rewriteFlightRows(sheet, id => id !== missionId, []);
    return { removed };
  } finally {
    lock.releaseLock();
  }
}


/* ----------------------------------------------------------
   UPLOAD IMMAGINI SU GITHUB
   Committa un file direttamente sul branch main del repo del
   sito, cosi' l'immagine e' subito disponibile all'URL finale
   dopo il deploy automatico di Vercel.
   ---------------------------------------------------------- */

const GITHUB_OWNER = 'flyingdonkeysdcs-cmd';
const GITHUB_REPO = 'sito';
const GITHUB_BRANCH = 'main';

function uploadImageToGithub(payload) {
  const path = payload.path; // es. "images/pilots/nomepilota_profilo.webp"
  const base64Data = payload.base64; // senza prefisso "data:...;base64,"

  if (!path) throw new Error('Percorso del file non specificato.');
  if (!base64Data) throw new Error('Nessun file ricevuto.');

  const token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!token) throw new Error('GITHUB_TOKEN non configurato nelle Proprietà dello script.');

  const apiUrl = 'https://api.github.com/repos/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/contents/' + path;
  const headers = {
    Authorization: 'Bearer ' + token,
    Accept: 'application/vnd.github+json'
  };

  let sha = null;
  const getResponse = UrlFetchApp.fetch(apiUrl + '?ref=' + GITHUB_BRANCH, {
    method: 'get',
    headers: headers,
    muteHttpExceptions: true
  });

  if (getResponse.getResponseCode() === 200) {
    sha = JSON.parse(getResponse.getContentText()).sha;
  }

  const putBody = {
    message: 'Portale admin: aggiorna ' + path,
    content: base64Data,
    branch: GITHUB_BRANCH
  };
  if (sha) putBody.sha = sha;

  const putResponse = UrlFetchApp.fetch(apiUrl, {
    method: 'put',
    headers: headers,
    contentType: 'application/json',
    payload: JSON.stringify(putBody),
    muteHttpExceptions: true
  });

  const code = putResponse.getResponseCode();
  if (code !== 200 && code !== 201) {
    throw new Error('Errore GitHub (' + code + '): ' + putResponse.getContentText());
  }

  return {
    path: path,
    url: 'https://www.flyingdonkeysvirtualsquadron.it/' + path
  };
}


/* ----------------------------------------------------------
   SOCIAL — PUBBLICAZIONE AUTOMATICA FACEBOOK + INSTAGRAM

   Pubblica a rotazione le foto della galleria del sito
   (images/gallery) sulla Pagina Facebook e sull'account
   Instagram professionale, nei giorni e all'ora scelti dal
   portale admin (scheda Social). Vedi admin/ISTRUZIONI-SOCIAL.md.

   Proprietà dello script richieste (mai nel codice):
     META_PAGE_ID      ID della Pagina Facebook
     META_PAGE_TOKEN   token della Pagina (permanente)
     META_IG_USER_ID   ID dell'account Instagram professionale
   Gestite dal portale (facoltative):
     SOCIAL_CAPTION    didascalia standard (altrimenti quella sotto)
     SOCIAL_SCHEDULE   giorni e ora (altrimenti SOCIAL_SCHEDULE_DEFAULT)

   Fogli usati (gestiti dal portale, creati da soli se mancano):
     "SocialLog"        storico: data, foto, ID post, errori
     "SocialDidascalie" colonna A = nome file (es. 3.webp),
                        colonna B = testo specifico per quella foto;
                        in fondo viene sempre aggiunta la standard
     "SocialCoda"       colonna A = foto nell'ordine di uscita,
                        colonna B = esclusa (TRUE = mai sui social)
   ---------------------------------------------------------- */

const SOCIAL_SITE_URL = 'https://www.flyingdonkeysvirtualsquadron.it';
const SOCIAL_GRAPH_URL = 'https://graph.facebook.com/v27.0';

/*
 * Giorni e ora di pubblicazione PREDEFINITI (fuso orario del progetto).
 * Dal portale admin (scheda Social) si possono cambiare: la scelta
 * viene salvata nella proprietà SOCIAL_SCHEDULE e ha la precedenza.
 */
const SOCIAL_SCHEDULE_DEFAULT = {
  days: ['MONDAY', 'WEDNESDAY', 'FRIDAY'],
  hour: 18
};

const SOCIAL_WEEKDAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];

const SOCIAL_DEFAULT_CAPTION =
  'Flying Donkeys Virtual Squadron ✈️\n' +
  'Squadriglia virtuale italiana su DCS World. Unisciti a noi!\n' +
  SOCIAL_SITE_URL + '\n\n' +
  '#DCSWorld #FlyingDonkeys #flightsim #simulazionevolo #aviazione';

const SOCIAL_SHEETS = {
  log: 'SocialLog',
  captions: 'SocialDidascalie',
  queue: 'SocialCoda'
};


/* Programmazione attuale: quella salvata dal portale, o la predefinita. */
function getSocialSchedule() {
  const saved = PropertiesService.getScriptProperties().getProperty('SOCIAL_SCHEDULE');
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed.days) && parsed.days.length && parsed.hour >= 0 && parsed.hour <= 23) return parsed;
    } catch (error) { /* valore rovinato: si usa la predefinita */ }
  }
  return SOCIAL_SCHEDULE_DEFAULT;
}


/*
 * Attiva (o aggiorna) la pubblicazione automatica con la programmazione
 * attuale. Si può eseguire dall'editor oppure dal portale admin.
 */
function setupSocialSchedule() {
  stopSocialSchedule();

  const schedule = getSocialSchedule();
  schedule.days.forEach(day => {
    ScriptApp.newTrigger('publishNextSocialPost')
      .timeBased()
      .onWeekDay(ScriptApp.WeekDay[day])
      .atHour(schedule.hour)
      .create();
  });

  getSocialLogSheet();
  Logger.log('Pubblicazione programmata: ' + schedule.days.join(', ') +
    ' tra le ' + schedule.hour + ':00 e le ' + (schedule.hour + 1) + ':00.');
}


/* Ferma la pubblicazione automatica. */
function stopSocialSchedule() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'publishNextSocialPost')
    .forEach(t => ScriptApp.deleteTrigger(t));
}


/* Prova senza pubblicare: mostra nel log quale foto e didascalia userebbe. */
function previewNextSocialPost() {
  const file = pickNextGalleryFile();
  Logger.log('Prossima foto: ' + file);
  Logger.log('URL immagine: ' + socialImageUrl(file));
  Logger.log('Didascalia:\n' + getSocialCaption(file));
}


/* Chiamata dai trigger (o a mano, per pubblicare subito). */
function publishNextSocialPost() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;

  try {
    const config = getSocialConfig();
    const file = pickNextGalleryFile();
    const imageUrl = socialImageUrl(file);
    const caption = getSocialCaption(file);

    // Verifica che la conversione in JPEG funzioni prima di pubblicare.
    const check = UrlFetchApp.fetch(imageUrl, { muteHttpExceptions: true });
    if (check.getResponseCode() !== 200) {
      throw new Error('Immagine non disponibile (' + check.getResponseCode() + '): ' + imageUrl);
    }

    let facebookId = '';
    let instagramId = '';
    const errors = [];

    try {
      facebookId = publishToFacebook(config, imageUrl, caption);
    } catch (error) {
      errors.push('Facebook: ' + (error.message || error));
    }

    try {
      instagramId = publishToInstagram(config, imageUrl, caption);
    } catch (error) {
      errors.push('Instagram: ' + (error.message || error));
    }

    getSocialLogSheet().appendRow([new Date(), file, facebookId, instagramId, errors.join(' | ')]);

    // Fa fallire l'esecuzione: Google manda una mail di errore al proprietario.
    if (errors.length) throw new Error(errors.join(' | '));

  } finally {
    lock.releaseLock();
  }
}


function getSocialConfig() {
  const props = PropertiesService.getScriptProperties();
  const config = {
    pageId: props.getProperty('META_PAGE_ID'),
    pageToken: props.getProperty('META_PAGE_TOKEN'),
    igUserId: props.getProperty('META_IG_USER_ID')
  };

  if (!config.pageId || !config.pageToken || !config.igUserId) {
    throw new Error('Proprietà dello script mancanti: META_PAGE_ID, META_PAGE_TOKEN, META_IG_USER_ID (vedi ISTRUZIONI-SOCIAL.md).');
  }
  return config;
}


function socialImageUrl(file) {
  return SOCIAL_SITE_URL + '/api/social-image?file=' + encodeURIComponent(file);
}


/*
 * Sceglie la foto: prima quelle mai pubblicate, nell'ordine della coda
 * (decisa dal portale admin, altrimenti 1, 2, 3...), poi, finito il
 * giro, quella pubblicata meno di recente. Le foto escluse non escono
 * mai. Le foto nuove aggiunte alla galleria entrano da sole in fondo.
 */
function pickNextGalleryFile(files, lastPosted, queue) {
  files = files || getGalleryFiles();
  lastPosted = lastPosted || getSocialLastPosted();
  queue = queue || getSocialQueue(files);

  if (!files.length) throw new Error('La galleria del sito è vuota.');

  const candidates = queue.order.filter(f => queue.excluded.indexOf(f) === -1);
  if (!candidates.length) throw new Error('Tutte le foto della galleria sono escluse dai social.');

  const never = candidates.filter(f => !lastPosted[f]);
  if (never.length) return never[0];

  // Array.sort è stabile: a parità di data resta l'ordine della coda.
  return candidates.slice().sort((a, b) => lastPosted[a] - lastPosted[b])[0];
}


/*
 * Coda dal foglio SocialCoda (colonna A = foto nell'ordine voluto,
 * colonna B = esclusa). Solo le foto ancora presenti in galleria;
 * quelle non elencate si aggiungono in fondo, nell'ordine del sito.
 */
function getSocialQueue(files) {
  files = files || getGalleryFiles();
  const order = [];
  const excluded = [];

  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SOCIAL_SHEETS.queue);
  if (sheet) {
    sheet.getDataRange().getValues().slice(1).forEach(r => {
      const file = String(r[0]).trim();
      if (!file || files.indexOf(file) === -1 || order.indexOf(file) !== -1) return;
      order.push(file);
      if (r[1] === true || String(r[1]).toUpperCase() === 'TRUE') excluded.push(file);
    });
  }

  files.forEach(f => { if (order.indexOf(f) === -1) order.push(f); });
  return { order: order, excluded: excluded };
}


/* Nomi dei file in images/gallery, nello stesso ordine del sito. */
function getGalleryFiles() {
  const response = UrlFetchApp.fetch(SOCIAL_SITE_URL + '/api/gallery');
  return JSON.parse(response.getContentText())
    .map(img => String(img.src).split('/').pop());
}


/* { "3.webp": Date ultima pubblicazione riuscita (almeno una piattaforma) } */
function getSocialLastPosted() {
  const lastPosted = {};
  getSocialLogSheet().getDataRange().getValues().slice(1).forEach(row => {
    const date = row[0];
    const file = String(row[1]);
    const ok = row[2] || row[3];
    if (file && ok && date instanceof Date) {
      if (!lastPosted[file] || date > lastPosted[file]) lastPosted[file] = date;
    }
  });
  return lastPosted;
}


/* { "3.webp": "didascalia specifica" } dal foglio SocialDidascalie */
function getSocialCaptionMap() {
  const map = {};
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SOCIAL_SHEETS.captions);
  if (sheet) {
    sheet.getDataRange().getValues().forEach(r => {
      const file = String(r[0]).trim();
      const caption = String(r[1]).trim();
      if (file && caption) map[file] = caption;
    });
  }
  return map;
}


function getSocialDefaultCaption() {
  return PropertiesService.getScriptProperties().getProperty('SOCIAL_CAPTION') || SOCIAL_DEFAULT_CAPTION;
}


/* Testo specifico della foto (se c'è) + didascalia standard in fondo. */
function getSocialCaption(file) {
  const custom = getSocialCaptionMap()[file];
  const standard = getSocialDefaultCaption();
  return custom ? custom + '\n\n' + standard : standard;
}


/* ---------- Azioni del portale admin (scheda "Social") ---------- */

function getSocialOverview() {
  const tz = Session.getScriptTimeZone();
  const fmt = d => Utilities.formatDate(d, tz, 'dd/MM/yyyy HH:mm');

  const files = getGalleryFiles();
  const lastPostedDates = getSocialLastPosted();
  const lastPosted = {};
  Object.keys(lastPostedDates).forEach(f => { lastPosted[f] = fmt(lastPostedDates[f]); });

  const log = getSocialLogSheet().getDataRange().getValues().slice(1)
    .filter(row => row[1])
    .map(row => ({
      date: row[0] instanceof Date ? fmt(row[0]) : String(row[0]),
      file: String(row[1]),
      facebook: String(row[2] || ''),
      instagram: String(row[3] || ''),
      errors: String(row[4] || '')
    }))
    .reverse()
    .slice(0, 30);

  const props = PropertiesService.getScriptProperties();
  const triggers = ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'publishNextSocialPost');
  const schedule = getSocialSchedule();
  const queue = getSocialQueue(files);

  let next = '';
  try { next = pickNextGalleryFile(files, lastPostedDates, queue); } catch (error) { /* nessuna foto disponibile */ }

  return {
    files: files,
    order: queue.order,
    excluded: queue.excluded,
    next: next,
    lastPosted: lastPosted,
    captions: getSocialCaptionMap(),
    defaultCaption: getSocialDefaultCaption(),
    log: log,
    schedule: {
      active: triggers.length > 0,
      days: schedule.days,
      hour: schedule.hour
    },
    configured: !!(props.getProperty('META_PAGE_ID') && props.getProperty('META_PAGE_TOKEN') && props.getProperty('META_IG_USER_ID'))
  };
}


/*
 * Salva giorni/ora e attiva o ferma la pubblicazione automatica.
 * payload: { days: ['MONDAY', ...], hour: 18, active: true }
 */
function saveSocialSchedule(payload) {
  const days = (payload.days || []).filter(d => SOCIAL_WEEKDAYS.indexOf(d) !== -1);
  const hour = Number(payload.hour);

  if (!days.length) throw new Error('Scegli almeno un giorno.');
  if (!(hour >= 0 && hour <= 23) || Math.floor(hour) !== hour) throw new Error('Ora non valida.');

  // Giorni in ordine di settimana, senza doppioni.
  const sorted = SOCIAL_WEEKDAYS.filter(d => days.indexOf(d) !== -1);
  PropertiesService.getScriptProperties()
    .setProperty('SOCIAL_SCHEDULE', JSON.stringify({ days: sorted, hour: hour }));

  if (payload.active) setupSocialSchedule();
  else stopSocialSchedule();

  return { days: sorted, hour: hour, active: !!payload.active };
}


/*
 * Salva l'ordine della coda e le foto escluse.
 * payload: { order: ['3.webp', '1.webp', ...], excluded: ['7.webp'] }
 */
function saveSocialQueue(payload) {
  const order = (payload.order || []).map(String);
  const excluded = (payload.excluded || []).map(String);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SOCIAL_SHEETS.queue);
  if (!sheet) sheet = ss.insertSheet(SOCIAL_SHEETS.queue);

  const rows = [['Foto', 'Esclusa']].concat(order.map(f => [f, excluded.indexOf(f) !== -1]));
  sheet.clearContents();
  sheet.getRange(1, 1, rows.length, 2).setValues(rows);
  sheet.setFrozenRows(1);

  return { saved: order.length };
}


/* Didascalia di una foto: testo vuoto = torna a quella standard. */
function saveSocialCaption(payload) {
  const file = String(payload.file || '').trim();
  const caption = String(payload.caption || '').trim();
  if (!file) throw new Error('Foto non specificata.');

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SOCIAL_SHEETS.captions);
  if (!sheet) {
    sheet = ss.insertSheet(SOCIAL_SHEETS.captions);
    sheet.appendRow(['Foto', 'Didascalia']);
    sheet.setFrozenRows(1);
  }

  const values = sheet.getDataRange().getValues();
  const index = values.findIndex(r => String(r[0]).trim() === file);

  if (index >= 0) {
    if (caption) sheet.getRange(index + 1, 2).setValue(caption);
    else sheet.deleteRow(index + 1);
  } else if (caption) {
    sheet.appendRow([file, caption]);
  }

  return { file: file, caption: caption };
}


/* Didascalia standard: testo vuoto = torna a quella scritta nello script. */
function saveSocialDefaultCaption(payload) {
  const caption = String(payload.caption || '').trim();
  const props = PropertiesService.getScriptProperties();
  if (caption) props.setProperty('SOCIAL_CAPTION', caption);
  else props.deleteProperty('SOCIAL_CAPTION');
  return { defaultCaption: getSocialDefaultCaption() };
}


/* "Pubblica ora": pubblica la prossima foto e restituisce l'esito. */
function publishSocialNow() {
  const before = getSocialLogSheet().getLastRow();
  let failure = '';

  try {
    publishNextSocialPost();
  } catch (error) {
    failure = String(error.message || error);
  }

  const sheet = getSocialLogSheet();
  if (sheet.getLastRow() === before) {
    throw new Error(failure || 'Pubblicazione già in corso, riprova tra un minuto.');
  }

  const row = sheet.getRange(sheet.getLastRow(), 1, 1, 5).getValues()[0];
  return {
    file: String(row[1]),
    facebook: String(row[2] || ''),
    instagram: String(row[3] || ''),
    errors: String(row[4] || '')
  };
}


function getSocialLogSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SOCIAL_SHEETS.log);
  if (!sheet) {
    sheet = ss.insertSheet(SOCIAL_SHEETS.log);
    sheet.appendRow(['Data', 'Foto', 'Post Facebook', 'Post Instagram', 'Errori']);
    sheet.setFrozenRows(1);
  }
  return sheet;
}


/* Chiamate alla Graph API di Meta: restituiscono il JSON o lanciano l'errore. */
function metaPost(path, params) {
  const response = UrlFetchApp.fetch(SOCIAL_GRAPH_URL + path, {
    method: 'post',
    payload: params,
    muteHttpExceptions: true
  });
  const data = JSON.parse(response.getContentText());
  if (data.error) throw new Error(data.error.message);
  return data;
}


function metaGet(path, params) {
  const query = Object.keys(params)
    .map(k => encodeURIComponent(k) + '=' + encodeURIComponent(params[k]))
    .join('&');
  const response = UrlFetchApp.fetch(SOCIAL_GRAPH_URL + path + '?' + query, { muteHttpExceptions: true });
  const data = JSON.parse(response.getContentText());
  if (data.error) throw new Error(data.error.message);
  return data;
}


function publishToFacebook(config, imageUrl, caption) {
  const data = metaPost('/' + config.pageId + '/photos', {
    url: imageUrl,
    message: caption,
    access_token: config.pageToken
  });
  return data.post_id || data.id;
}


/* Instagram: 1) crea il contenitore, 2) attende che sia pronto, 3) pubblica. */
function publishToInstagram(config, imageUrl, caption) {
  const container = metaPost('/' + config.igUserId + '/media', {
    image_url: imageUrl,
    caption: caption,
    access_token: config.pageToken
  });

  for (let i = 0; i < 10; i++) {
    const status = metaGet('/' + container.id, {
      fields: 'status_code',
      access_token: config.pageToken
    }).status_code;

    if (status === 'FINISHED') break;
    if (status === 'ERROR' || status === 'EXPIRED') {
      throw new Error('Instagram non ha accettato la foto (stato ' + status + ').');
    }
    Utilities.sleep(3000);
  }

  const published = metaPost('/' + config.igUserId + '/media_publish', {
    creation_id: container.id,
    access_token: config.pageToken
  });
  return published.id;
}


/* ----------------------------------------------------------
   ANNUNCI MEDAGLIE SU DISCORD

   Ricalcola le medaglie di tutti i piloti con le stesse regole
   della pagina pilota (pilota.js, sezione 5b) e annuncia su
   Discord quelle nuove, con nastrino e immagine della medaglia.

   Configurazione (vedi admin/ISTRUZIONI-DISCORD.md):
     - Proprietà dello script DISCORD_WEBHOOK_URL: l'URL del
       webhook del canale Discord (senza, non succede nulla)
     - Proprietà dello script DISCORD_ROLE_IDS: ID dei ruoli da
       taggare (PILOTA, CADETTO), separati da virgola
     - eseguire una volta installMedalTrigger() per il controllo
       orario (copre le modifiche fatte a mano nel foglio)

   Il foglio "MedaglieAnnunciate" ricorda cosa è già stato
   annunciato. Al primo avvio viene riempito con le medaglie
   attuali SENZA annunciarle. Una medaglia viene annunciata
   una sola volta per pilota, anche se la perde e la riprende.

   ATTENZIONE: se si modifica la logica delle medaglie in
   pilota.js va aggiornata anche qui.
   ---------------------------------------------------------- */

const MEDAL_CHECK_ACTIONS = [
  'saveRosterPilot', 'recordAttendance', 'saveMedalGroup', 'importFlightStats'
];  // più 'uploadServerStats', gestita a parte in doPost

const MEDAL_SITE_URL = 'https://www.flyingdonkeysvirtualsquadron.it';
const MEDAL_MAX_PER_RUN = 15;          // il resto al giro successivo
const MEDAL_ANNOUNCE_HEADERS = ['Pilota', 'Medaglia', 'Titolo', 'Annunciata il'];

/* Uguali a pilota.js */
const MEDAL_SPECIAL = ['FCR_VET', 'ASTRA', 'ASTRA_MAJ'];
const MEDAL_ASTRA_STAT = 'Record Altitudine di Squadriglia';
const MEDAL_ASTRA_MIN = 65000;

/* Totali di volo usabili nelle regole (FLIGHT_GROUPS in pilota.js) */
const MEDAL_FLIGHT_COLUMNS = [
  ['Ore di Volo', 'Ore di volo'],
  ['Sortite', 'Sortite'],
  ['Rifornimenti in Volo', 'Rifornimenti in volo'],
  ['Contatti Tanker', 'Contatti tanker'],
  ['Tempo al Tanker', 'Minuti al tanker'],
  ['Decolli', 'Decolli'],
  ['Atterraggi', 'Atterraggi'],
  ['Appontaggi', 'Appontaggi'],
  ['Aerei Abbattuti', 'Kill aerei'],
  ['Elicotteri Abbattuti', 'Kill elicotteri'],
  ['Mezzi di Terra Distrutti', 'Kill terra'],
  ['Navi Affondate', 'Kill navi'],
  ['Strutture Distrutte', 'Kill strutture'],
  ['Vittorie PvP', 'Kill PvP'],
  ['Abbattimenti Subiti', 'Morti'],
  ['Eiezioni', 'Eiezioni'],
  ['Schianti', 'Schianti']
];


function medalNormalize(value) {
  return String(value || '').trim().toLowerCase();
}

function medalNumber(value) {
  const number = Number(String(value || '').replace(',', '.'));
  return isNaN(number) ? 0 : number;
}

/* Colonna "Ritirata" di RegoleMedaglie (uguale a pilota.js) */
function medalIsRetired(value) {
  return ['si', 'sì', 'true', 'vero', 'x'].includes(medalNormalize(value));
}

/* Una targhetta può non avere immagine: il sito la disegna col titolo */
function medalCanShow(rule) {
  return !!rule.img || rule.tipo.includes('TARGA');
}

function medalIsTrue(value) {
  return ['TRUE', 'VERO'].includes(String(value || '').trim().toUpperCase());
}


/* Regole dal foglio RegoleMedaglie (stesse colonne di pilota.js),
   senza le medaglie ritirate */
function readMedalRulesForAnnouncements() {
  return getSheet(SHEET_NAMES.medalRules).getDataRange().getDisplayValues()
    .slice(1)
    .map(row => ({
      med:               String(row[0] || '').trim(),
      statistica:        String(row[1] || '').trim(),
      tipo:              String(row[2] || '').trim().toUpperCase(),
      valore:            String(row[3] || '').trim(),
      img:               String(row[5] || '').trim(),
      descrizione:       String(row[6] || '').trim(),
      immagineDettaglio: String(row[7] || '').trim(),
      titolo:            String(row[8] || '').trim(),
      ritirata:          medalIsRetired(row[11]),
      imgTarga:          String(row[12] || '').trim()
    }))
    .filter(rule => !rule.ritirata);
}


/* Anni compiuti da una data gg/mm/aaaa a oggi, null se la data manca
   (uguale a serviceYears in common.js) */
function serviceYears(value) {
  const text = String(value || '').trim();
  const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!match) return null;

  const now = new Date();
  const [day, month, year] = match.slice(1).map(Number);
  const beforeAnniversary =
    now.getMonth() + 1 < month || (now.getMonth() + 1 === month && now.getDate() < day);

  return Math.max(0, now.getFullYear() - year - (beforeAnniversary ? 1 : 0));
}


/* Roster come lo legge il sito (valori formattati), con in coda le
   colonne "virtuali" dei totali di volo di ogni pilota */
function readRosterForAnnouncements() {
  const values = getSheet(SHEET_NAMES.roster).getDataRange().getDisplayValues();
  const headers = values[0].map(h => String(h || '').trim());
  const rows = values.slice(1).filter(row => String(row[0] || '').trim() !== '');

  /* "Anni di Attività" si calcola da "Anno di Iscrizione", come nel sito */
  const joinedIndex = headers.indexOf('Anno di Iscrizione');
  const yearsIndex = headers.indexOf('Anni di Attività');
  if (joinedIndex !== -1 && yearsIndex !== -1) {
    rows.forEach(row => {
      const years = serviceYears(row[joinedIndex]);
      if (years !== null) row[yearsIndex] = String(years);
    });
  }

  const flightSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.flights);
  if (!flightSheet) return { headers, rows };

  const flightValues = flightSheet.getDataRange().getDisplayValues();
  const flightHeaders = flightValues[0].map(h => String(h || '').trim());
  const pilotIndex = flightHeaders.indexOf('Pilota');
  if (pilotIndex === -1) return { headers, rows };

  const totals = {};
  flightValues.slice(1).forEach(row => {
    const pilot = medalNormalize(row[pilotIndex]);
    if (!pilot) return;
    totals[pilot] = totals[pilot] || {};
    MEDAL_FLIGHT_COLUMNS.forEach(([, key]) => {
      const index = flightHeaders.indexOf(key);
      if (index !== -1) totals[pilot][key] = (totals[pilot][key] || 0) + medalNumber(row[index]);
    });
  });

  return {
    headers: headers.concat(MEDAL_FLIGHT_COLUMNS.map(([label]) => label)),
    rows: rows.map(row => {
      const t = totals[medalNormalize(row[0])];
      return row.concat(MEDAL_FLIGHT_COLUMNS.map(([, key]) =>
        t ? String(Math.round((t[key] || 0) * 100) / 100) : ''
      ));
    })
  };
}


/* Stessa logica di computeEarnedMedals in pilota.js */
function computeMedalsForPilot(headers, allRows, rules, pilotRow) {
  const valStat = (name, row) => {
    const index = headers.findIndex(h => medalNormalize(h) === medalNormalize(name));
    return index >= 0 ? String((row || pilotRow)[index] || '').trim() : '';
  };

  const medals = [];

  const isVet =
    medalNormalize(valStat('Livello Pilota')) === 'fcr' &&
    medalNumber(valStat('Anni di Attività')) >= 4;

  const qualifications = [
    valStat('Aereo Principale'), valStat('Aereo Secondario'), valStat('Aereo WW2')
  ].filter(Boolean);

  rules.forEach(rule => {
    if (!rule.med || !medalCanShow(rule) || !rule.statistica) return;
    if (MEDAL_SPECIAL.includes(rule.med)) return;
    if (!rule.tipo.includes('BOOL') && !rule.tipo.includes('TESTO')) return;
    if (rule.med === 'FCR' && isVet) return;

    const dato = valStat(rule.statistica);

    if (rule.tipo.includes('BOOL') && medalIsTrue(dato)) medals.push(rule);

    if (rule.tipo.includes('TESTO')) {
      if (rule.tipo.includes('BADGE')) {
        if (qualifications.some(a => medalNormalize(a) === medalNormalize(rule.valore))) medals.push(rule);
      } else if (medalNormalize(dato) === medalNormalize(rule.valore)) {
        medals.push(rule);
      }
    }
  });

  if (isVet) {
    const fcrVet = rules.find(rule => rule.med === 'FCR_VET');
    if (fcrVet && medalCanShow(fcrVet)) medals.unshift(fcrVet);
  }

  const numericStats = Array.from(new Set(
    rules.filter(rule => rule.statistica && rule.tipo.includes('NUM')).map(rule => rule.statistica)
  ));

  numericStats.forEach(statistica => {
    const value = medalNumber(valStat(statistica));
    const best = rules
      .filter(rule =>
        medalNormalize(rule.statistica) === medalNormalize(statistica) &&
        rule.tipo.includes('NUM') &&
        medalNumber(rule.valore) <= value
      )
      .sort((a, b) => medalNumber(b.valore) - medalNumber(a.valore))[0];

    if (best && medalCanShow(best)) medals.push(best);
  });

  const astraValue = medalNumber(valStat(MEDAL_ASTRA_STAT));
  const astraValues = allRows.map(row => medalNumber(valStat(MEDAL_ASTRA_STAT, row))).filter(v => v > 0);
  const astraMax = astraValues.length ? Math.max.apply(null, astraValues) : 0;

  if (astraValue >= MEDAL_ASTRA_MIN) {
    const code = astraValue === astraMax ? 'ASTRA_MAJ' : 'ASTRA';
    const astraRule = rules.find(rule => rule.med === code);
    if (astraRule && medalCanShow(astraRule)) medals.push(astraRule);
  }

  return medals;
}


/* Tutte le medaglie attuali: [{ pilota, rule }] */
function computeAllMedals() {
  const roster = readRosterForAnnouncements();
  const rules = readMedalRulesForAnnouncements();
  const result = [];

  roster.rows.forEach(row => {
    const pilota = String(row[0] || '').trim();
    computeMedalsForPilot(roster.headers, roster.rows, rules, row)
      .forEach(rule => result.push({ pilota, rule }));
  });

  return result;
}


function medalAbsoluteUrl(value) {
  const url = String(value || '').trim();
  if (!url || ['-', 'n/a', 'na', 'null', 'undefined'].includes(url.toLowerCase())) return '';
  if (/^https?:\/\//i.test(url)) return url;
  return MEDAL_SITE_URL + '/' + url.replace(/^\.?\//, '');
}


/* ID numerici dei ruoli Discord da taggare (proprietà DISCORD_ROLE_IDS) */
function getDiscordRoleIds() {
  const raw = PropertiesService.getScriptProperties().getProperty('DISCORD_ROLE_IDS') || '';
  return raw.split(/[\s,;]+/).map(id => id.replace(/[^0-9]/g, '')).filter(Boolean);
}


function postMedalToDiscord(webhookUrl, pilota, rule, options) {
  const roleIds = options && options.noMentions ? [] : getDiscordRoleIds();
  const mentions = roleIds.map(id => '<@&' + id + '>').join(' ');

  const kind = rule.tipo.includes('WINGS')
    ? 'il brevetto'
    : rule.tipo.includes('BADGE') ? "l'abilitazione"
    : rule.tipo.includes('TARGA') ? 'la targhetta' : 'la medaglia';

  const title = (rule.titolo || rule.med).trim();
  const ribbon = medalAbsoluteUrl(rule.tipo.includes('TARGA') ? rule.imgTarga : rule.img);
  const medal = medalAbsoluteUrl(rule.immagineDettaglio);
  const pilotUrl = MEDAL_SITE_URL + '/pilota.html?nome=' + encodeURIComponent(pilota);

  const embed = {
    title: '🎖️ ' + pilota + ' ha ottenuto ' + kind + ' ' + title,
    url: pilotUrl,
    description: (rule.descrizione || '').slice(0, 1000),
    color: 0x00d9ff,
    footer: { text: 'Flying Donkeys Virtual Squadron' },
    timestamp: new Date().toISOString()
  };

  if (ribbon) embed.thumbnail = { url: ribbon };
  if (medal) embed.image = { url: medal };
  else if (ribbon) embed.image = { url: ribbon };

  const response = UrlFetchApp.fetch(webhookUrl, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      username: 'Flying Donkeys',
      content: (mentions ? mentions + '\n' : '') +
        '**' + pilota + '** ha ottenuto ' + kind + ' **' + title + '**!',
      embeds: [embed],
      /* Solo i ruoli configurati possono essere taggati */
      allowed_mentions: { parse: [], roles: roleIds }
    }),
    muteHttpExceptions: true
  });

  const code = response.getResponseCode();
  if (code >= 300) throw new Error('Discord ha risposto ' + code + ': ' + response.getContentText().slice(0, 200));
}


/* Confronta le medaglie attuali con quelle già annunciate e annuncia
   le nuove. Restituisce { announced, pending, seeded } */
function announceNewMedals() {
  const webhookUrl = PropertiesService.getScriptProperties().getProperty('DISCORD_WEBHOOK_URL');
  if (!webhookUrl) return { announced: 0, pending: 0, seeded: false };

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { announced: 0, pending: 0, seeded: false };

  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = spreadsheet.getSheetByName(SHEET_NAMES.medalAnnouncements);
    const firstRun = !sheet;

    if (firstRun) {
      sheet = ensureSheetWithHeaders(SHEET_NAMES.medalAnnouncements, MEDAL_ANNOUNCE_HEADERS);
    }

    const known = new Set(
      sheet.getDataRange().getDisplayValues().slice(1)
        .map(row => medalNormalize(row[0]) + '|' + medalNormalize(row[1]))
    );

    const fresh = computeAllMedals().filter(item =>
      !known.has(medalNormalize(item.pilota) + '|' + medalNormalize(item.rule.med))
    );

    const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm');

    /* Primo avvio: registra tutto senza annunciare */
    if (firstRun) {
      if (fresh.length) {
        sheet.getRange(2, 1, fresh.length, 4).setValues(
          fresh.map(item => [item.pilota, item.rule.med, item.rule.titolo, 'già posseduta'])
        );
      }
      return { announced: 0, pending: 0, seeded: true };
    }

    let announced = 0;

    for (const item of fresh.slice(0, MEDAL_MAX_PER_RUN)) {
      postMedalToDiscord(webhookUrl, item.pilota, item.rule);
      sheet.appendRow([item.pilota, item.rule.med, item.rule.titolo, today]);
      announced++;
      Utilities.sleep(1200); // limite di Discord: pochi messaggi al secondo
    }

    return { announced, pending: fresh.length - announced, seeded: false };

  } finally {
    lock.releaseLock();
  }
}


/* Da eseguire UNA volta dall'editor: controllo ogni ora */
function installMedalTrigger() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'announceNewMedals')
    .forEach(t => ScriptApp.deleteTrigger(t));

  ScriptApp.newTrigger('announceNewMedals').timeBased().everyHours(1).create();
  return announceNewMedals();
}


/* Da eseguire dall'editor per provare il webhook (messaggio di prova).
   Non tagga i ruoli; per provare anche i tag: testDiscordWebhookWithRoles */
function testDiscordWebhookWithRoles() {
  testDiscordWebhook(true);
}

function testDiscordWebhook(withRoles) {
  const webhookUrl = PropertiesService.getScriptProperties().getProperty('DISCORD_WEBHOOK_URL');
  if (!webhookUrl) throw new Error('Manca la proprietà DISCORD_WEBHOOK_URL');

  const rule = readMedalRulesForAnnouncements().find(r => r.img) || { med: 'TEST', tipo: '', titolo: 'Prova' };
  postMedalToDiscord(webhookUrl, 'Pilota di prova', Object.assign({}, rule, {
    descrizione: 'Messaggio di prova degli annunci medaglie: se lo vedi, il collegamento funziona.'
  }), { noMentions: withRoles !== true });
}


/* Anteprima dall'editor: cosa verrebbe annunciato, senza inviare */
function previewMedalAnnouncements() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.medalAnnouncements);
  const known = new Set(
    sheet ? sheet.getDataRange().getDisplayValues().slice(1)
      .map(row => medalNormalize(row[0]) + '|' + medalNormalize(row[1])) : []
  );

  const fresh = computeAllMedals()
    .filter(item => !known.has(medalNormalize(item.pilota) + '|' + medalNormalize(item.rule.med)))
    .map(item => item.pilota + ' -> ' + item.rule.med + ' (' + item.rule.titolo + ')');

  console.log(sheet ? fresh.join('\n') || 'Nessuna medaglia nuova.' :
    'Primo avvio: ' + fresh.length + ' medaglie verrebbero registrate senza annunci.');
  return fresh;
}


/* ----------------------------------------------------------
   INVIO AUTOMATICO DAL SERVER DCS

   Lo script PowerShell sul PC del server (dcs-server/
   FDStats-Upload.ps1) manda ogni file .json nuovo o cambiato.
   Qui:
     - il file viene salvato nel foglio VoliServer (così il
       portale può completare gli abbinamenti in seguito);
     - i piloti con UCID già abbinato (foglio PilotiUCID) vengono
       importati subito in VoliDCS;
     - gli altri compaiono nel portale, scheda Statistiche volo,
       sotto "Dal server: piloti da abbinare".

   Codice di invio: proprietà dello script STATS_UPLOAD_TOKEN.
   ---------------------------------------------------------- */

const SERVER_UPLOAD_HEADERS = ['MissionID', 'Data', 'Missione', 'Ricevuto', 'UCID ignorati', 'JSON'];
const SERVER_UPLOAD_MAX_CHARS = 48000; // limite di una cella di Google Sheets: 50.000


/* Stessa conversione di playerTotals nel portale admin */
function serverPlayerTotals(player) {
  const kills = player.kills || {};
  const aircraft = player.aircraft || {};
  const round2 = n => Math.round(n * 100) / 100;
  const seconds = Object.keys(aircraft).reduce((sum, k) => sum + (Number(aircraft[k]) || 0), 0);

  return {
    ucid: String(player.ucid || ''),
    nome: String(player.name || ''),
    sortite: player.sorties || 0,
    ore: round2(seconds / 3600),
    decolli: player.takeoffs || 0,
    atterraggi: player.landings || 0,
    appontaggi: player.traps || 0,
    killAerei: kills.air || 0,
    killElicotteri: kills.heli || 0,
    killTerra: kills.ground || 0,
    killNavi: kills.ship || 0,
    killStrutture: (kills.structure || 0) + (kills.other || 0),
    killPvp: player.pvp || 0,
    morti: player.deaths || 0,
    eiezioni: player.ejections || 0,
    schianti: player.crashes || 0,
    fuocoAmico: (player.friendlyFire || 0) + (player.teamKills || 0),
    rifornimenti: player.refuels || 0,
    contattiTanker: player.refuelContacts || 0,
    minutiTanker: Math.round((player.refuelSeconds || 0) / 60),
    velivoli: Object.keys(aircraft)
      .filter(type => aircraft[type] > 0)
      .map(type => type + '=' + round2(aircraft[type] / 3600))
      .join('; ')
  };
}


function serverMissionDate(data) {
  return String(data.start || '').slice(0, 10).split('-').reverse().join('/');
}


function readUcidLinks() {
  ensureSheetWithHeaders(SHEET_NAMES.pilotUcids, UCID_HEADERS);
  const links = {};
  getSheetAsObjects(SHEET_NAMES.pilotUcids).rows.forEach(row => {
    const ucid = String(row.UCID || '').trim();
    const pilota = String(row.Pilota || '').trim();
    if (ucid && pilota) links[ucid] = pilota;
  });
  return links;
}


function uploadServerStats(payload) {
  const text = String(payload.fileText || '');
  if (!text) throw new Error('File vuoto.');
  if (text.length > SERVER_UPLOAD_MAX_CHARS) throw new Error('File troppo grande (' + text.length + ' caratteri).');

  let data;
  try { data = JSON.parse(text); } catch (error) { throw new Error('Il file non è un JSON valido.'); }

  if (data.format !== 'fd-stats' || !data.missionId || !Array.isArray(data.players)) {
    throw new Error('Il file non è un file FDStats.');
  }

  const missionId = String(data.missionId).trim().slice(0, 120);
  const links = readUcidLinks();

  /* 1. Salva (o aggiorna) il file grezzo */
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = ensureSheetWithHeaders(SHEET_NAMES.serverUploads, SERVER_UPLOAD_HEADERS);
    sheet.getRange('A:A').setNumberFormat('@');
    const values = sheet.getDataRange().getValues();
    const index = values.findIndex((row, i) => i > 0 && String(row[0]).trim() === missionId);
    const now = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm');
    const ignored = index > 0 ? String(values[index][4] || '') : '';
    const record = [missionId, serverMissionDate(data), String(data.mission || ''), now, ignored, text];

    if (index > 0) sheet.getRange(index + 1, 1, 1, record.length).setValues([record]);
    else sheet.appendRow(record);
  } finally {
    lock.releaseLock();
  }

  /* 2. Importa subito i piloti già conosciuti */
  const players = data.players.filter(p => p && p.ucid);
  const known = players.filter(p => links[p.ucid]);
  const unknown = players.filter(p => !links[p.ucid]).map(p => String(p.name || p.ucid));

  let imported = 0;
  if (known.length) {
    imported = importFlightStats({
      missionId,
      data: serverMissionDate(data),
      missione: String(data.mission || ''),
      teatro: String(data.theatre || ''),
      fonte: 'Server FD',
      rows: known.map(p => Object.assign(serverPlayerTotals(p), { pilota: links[p.ucid] }))
    }).imported;
  }

  return { missionId, imported, unknown };
}


/* Missioni arrivate dal server con giocatori non ancora abbinati */
function getPendingServerUploads(linkRows) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.serverUploads);
  if (!sheet) return [];

  const links = {};
  (linkRows || []).forEach(row => {
    const ucid = String(row.UCID || '').trim();
    if (ucid && String(row.Pilota || '').trim()) links[ucid] = true;
  });

  const pending = [];

  sheet.getDataRange().getValues().slice(1).forEach(row => {
    let data;
    try { data = JSON.parse(String(row[5] || '')); } catch (error) { return; }

    const ignored = String(row[4] || '').split(/[\s,;]+/).filter(Boolean);
    const unknown = (data.players || []).filter(p =>
      p && p.ucid && !links[p.ucid] && !ignored.includes(p.ucid)
    );

    if (unknown.length) {
      pending.push({
        missionId: String(row[0]).trim(),
        data: String(row[1] || ''),
        missione: String(row[2] || ''),
        ricevuto: String(row[3] || ''),
        nomi: unknown.map(p => String(p.name || p.ucid))
      });
    }
  });

  return pending.sort((a, b) => b.missionId.localeCompare(a.missionId));
}


/* Il file completo, per aprirlo nell'anteprima del portale */
function getServerUpload(payload) {
  const missionId = String(payload.missionId || '').trim();
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.serverUploads);
  if (!sheet || !missionId) throw new Error('Missione non trovata.');

  const row = sheet.getDataRange().getValues().find((r, i) => i > 0 && String(r[0]).trim() === missionId);
  if (!row) throw new Error('Missione non trovata.');

  return { fileText: String(row[5] || '') };
}


/* Segna come "ospiti" tutti i giocatori ancora non abbinati */
function markServerUploadHandled(missionId) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAMES.serverUploads);
  if (!sheet) return;

  const links = readUcidLinks();
  const values = sheet.getDataRange().getValues();
  const index = values.findIndex((r, i) => i > 0 && String(r[0]).trim() === missionId);
  if (index < 1) return;

  let data;
  try { data = JSON.parse(String(values[index][5] || '')); } catch (error) { return; }

  const ignored = (data.players || [])
    .filter(p => p && p.ucid && !links[p.ucid])
    .map(p => p.ucid);

  sheet.getRange(index + 1, 5).setValue(ignored.join(', '));
}


function ignoreServerPlayers(payload) {
  const missionId = String(payload.missionId || '').trim();
  if (!missionId) throw new Error('Nessuna missione specificata.');
  markServerUploadHandled(missionId);
  return { ok: true };
}
