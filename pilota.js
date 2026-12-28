/* ==========================================================
   PAGINA PROFILO PILOTA  (pilota.html?nome=<Pilota>)

   1. Riferimenti DOM e pilota selezionato
   2. Aspetto: divisa, logo reparto, foto profilo e sfondo
   3. Popup immagini (foto profilo / logo reparto)
   4. Statistiche
   5. Medagliere
      5a. Regole lette dal foglio RegoleMedaglie
      5b. Assegnazione medaglie (logica delle regole)
      5c. Rendering divisa: brevetto, badge, rack nastrini
      5d. Popup nastrini
   6. Avvio

   Richiede common.js (oggetto FD).
   ========================================================== */

document.addEventListener('DOMContentLoaded', () => {

  const {
    SHEETS,
    escapeHTML,
    safeAssetUrl,
    loadSheet,
    normalize,
    getCellByHeader
  } = FD;


  /* ----------------------------------------------------------
     1. RIFERIMENTI DOM E PILOTA SELEZIONATO
     ---------------------------------------------------------- */

  const pilotNameTitle     = document.getElementById('pilotNameTitle');
  const pilotStats         = document.getElementById('pilotStats');
  const pilotMedals        = document.getElementById('pilotMedals');
  const pilotBadges        = document.getElementById('pilotBadges');
  const pilotPlates        = document.getElementById('pilotPlates');
  const pilotNameplate     = document.getElementById('pilotNameplate');
  const pilotWingsElement  = document.getElementById('pilotWings');
  const pilotProfileImage  = document.getElementById('pilotProfileImage');
  const pilotAircraftLogo  = document.getElementById('pilotAircraftLogo');
  const pilotUniformBody   = document.getElementById('pilotUniformBody');
  const pilotUniformLapel  = document.getElementById('pilotUniformLapel');
  const pilotUniformAscot  = document.getElementById('pilotUniformAscot');

  const selectedPilot =
    new URLSearchParams(window.location.search).get('nome');

  if (!pilotNameTitle || !pilotStats) return;

  if (!selectedPilot) {
    pilotNameTitle.textContent = 'Pilota non selezionato';
    pilotStats.innerHTML =
      '<p class="muted">Torna al roster e seleziona un pilota.</p>';
    return;
  }

  pilotNameTitle.textContent = selectedPilot;


  /* Velivoli: logo reparto, titolo e descrizione del popup */
  const AIRCRAFT = {
    'F-16C': {
      logo: 'images/logo-f16.png',
      title: 'F-16C Fighting Falcon',
      description: 'Pilota assegnato al reparto F-16C.'
    },
    'F/A-18C': {
      logo: 'images/logo-fa18.png',
      title: 'F/A-18C Hornet',
      description: 'Pilota assegnato al reparto F/A-18C.'
    }
  };

  /* Colonna "Aereo Principale" (colonna D) del foglio Statistiche */
  function getMainAircraft(pilotRow) {
    return String(pilotRow[3] || '').trim().toUpperCase();
  }


  /* ----------------------------------------------------------
     2. ASPETTO: DIVISA, LOGO REPARTO, FOTO E SFONDO
     ---------------------------------------------------------- */

  async function loadPilotVisuals(pilotRow) {

    const aircraft  = getMainAircraft(pilotRow);
    const pilotName = String(pilotRow[0] || '').trim().toUpperCase();

    /* Ascot: solo per Polonio */
    if (pilotUniformAscot) {
      pilotUniformAscot.hidden = pilotName !== 'POLONIO';
    }

    /* Divisa: blu Navy per i piloti F/A-18C, standard per gli altri */
    const isNavyPilot = aircraft === 'F/A-18C';

    if (pilotUniformBody) {
      pilotUniformBody.src = isNavyPilot
        ? 'images/donkey_body_navy.webp'
        : 'images/donkey_body.webp';
    }

    if (pilotUniformLapel) {
      pilotUniformLapel.src = isNavyPilot
        ? 'images/donkey_rever_navy.webp'
        : 'images/donkey_rever.webp';
    }

    /* Logo reparto */
    if (pilotAircraftLogo && AIRCRAFT[aircraft]) {
      pilotAircraftLogo.src = AIRCRAFT[aircraft].logo;
      pilotAircraftLogo.hidden = false;
    }

    /* Foto profilo e immagine di sfondo dal foglio foto piloti */
    try {
      const photoRows = await loadSheet(SHEETS.pilotPhotos);
      const headers = photoRows[0] || [];

      const photoRow = photoRows
        .slice(1)
        .find(row => normalize(row[0]) === normalize(selectedPilot));

      if (photoRow) {
        const profileUrl = safeAssetUrl(
          getCellByHeader(headers, photoRow, 'FotoProfilo')
        );

        const headerUrl = safeAssetUrl(
          getCellByHeader(headers, photoRow, 'FotoHeader')
        );

        if (profileUrl && pilotProfileImage) {
          pilotProfileImage.src = profileUrl;
        }

        clearPageBackground();

        /* Lo sfondo viene applicato solo se l'immagine si carica davvero */
        if (headerUrl) {
          const testImage = new Image();

          testImage.onload = () => {
            document.body.style.setProperty('--pilot-page-bg', `url("${headerUrl}")`);
            document.body.classList.add('has-pilot-page-bg');
          };

          testImage.onerror = clearPageBackground;

          testImage.src = headerUrl;
        }
      }

    } catch (error) {
      console.warn('Immagini pilota non disponibili:', error);
    }

    setupPilotImagePopups(pilotRow);
  }


  function clearPageBackground() {
    document.body.style.removeProperty('--pilot-page-bg');
    document.body.classList.remove('has-pilot-page-bg');
  }


  /* ----------------------------------------------------------
     3. POPUP IMMAGINI (foto profilo / logo reparto)
     ---------------------------------------------------------- */

  function setupPilotImagePopups(pilotRow) {

    const modal            = document.getElementById('pilotImageModal');
    const closeBtn         = document.getElementById('closePilotImageModal');
    const modalImg         = document.getElementById('pilotImageModalImg');
    const modalTitle       = document.getElementById('pilotImageModalTitle');
    const modalDescription = document.getElementById('pilotImageModalDescription');

    if (!modal || !closeBtn || !modalImg || !modalTitle || !modalDescription) {
      return;
    }

    function openPilotImageModal(src, title, description) {
      modalImg.src = src;
      modalTitle.textContent = title;
      modalDescription.textContent = description;

      modal.hidden = false;
      document.body.style.overflow = 'hidden';
    }

    function closePilotImageModal() {
      modal.hidden = true;
      modalImg.src = '';
      document.body.style.overflow = '';
    }

    closeBtn.onclick = closePilotImageModal;

    modal.onclick = event => {
      if (event.target === modal) {
        closePilotImageModal();
      }
    };

    if (pilotProfileImage) {
      pilotProfileImage.classList.add('pilot-clickable-image');

      pilotProfileImage.onclick = () => {
        openPilotImageModal(
          pilotProfileImage.src,
          selectedPilot,
          'Foto profilo del pilota.'
        );
      };
    }

    if (pilotAircraftLogo) {
      pilotAircraftLogo.classList.add('pilot-clickable-image');

      pilotAircraftLogo.onclick = () => {
        const info = AIRCRAFT[getMainAircraft(pilotRow)];

        openPilotImageModal(
          pilotAircraftLogo.src,
          info ? info.title : 'Reparto',
          info ? info.description : 'Logo di appartenenza del pilota.'
        );
      };
    }

    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !modal.hidden) {
        closePilotImageModal();
      }
    });
  }


  /* ----------------------------------------------------------
     4. LOGBOOK DEL PILOTA
     Le colonne del foglio Statistiche vengono divise in sezioni
     (Profilo, Attività, Campagne, Riconoscimenti, Altro) e
     mostrate come le pagine di un libretto di volo: righe
     "voce ........ valore". Le colonne nuove aggiunte al foglio
     finiscono da sole nella sezione giusta in base al nome.
     Esclusi: nome pilota, "Ultima attività", valori vuoti, 0 e
     FALSE. I valori TRUE diventano voci di Riconoscimenti.
     ---------------------------------------------------------- */

  const PROFILE_COLUMNS = [
    'Modex', 'Livello Pilota', 'Aereo Principale', 'Aereo Secondario',
    'Aereo WW2', 'Anno di Iscrizione', 'Anni di Attività'
  ];

  /* Riga "voce ..... valore" del logbook */
  function logRow(label, value, extraClass = '') {
    return `
          <div class="logbook-row ${extraClass}">
            <span class="logbook-label">${escapeHTML(label)}</span>
            <span class="logbook-leader" aria-hidden="true"></span>
            <strong class="logbook-value">${escapeHTML(value)}</strong>
          </div>
        `;
  }

  /* Pagina del logbook: titolo + righe (o contenuto già pronto) */
  function logPanel(title, body, extraClass = '') {
    if (!body) return '';

    return `
          <article class="logbook-panel ${extraClass}">
            <header class="logbook-panel-head">
              <h3>${escapeHTML(title)}</h3>
            </header>
            <div class="logbook-panel-body">${body}</div>
          </article>
        `;
  }

  /* Da "Missioni svolte campagna "Levantine"" a "Levantine" */
  function campaignName(header) {
    const quoted = header.match(/["“«](.+?)["”»]/);
    if (quoted) return quoted[1];
    return header.replace(/^(partecipazione alla |missioni svolte )?campagna\s*/i, '');
  }

  function renderPilotStats(headers, pilotRow) {

    const profile = [];
    const activity = [];
    const campaigns = {};
    const honours = [];
    const other = [];

    headers.forEach((rawHeader, index) => {
      const header = String(rawHeader || '').trim();

      if (!header || index === 0) return;
      if (header.toLowerCase() === 'ultima attività') return;

      const value = String(pilotRow[index] || '').trim();

      if (value === '' || value === '0') return;
      if (value.toUpperCase() === 'FALSE') return;

      const isBool = value.toUpperCase() === 'TRUE';

      if (/campagna/i.test(header)) {
        const name = campaignName(header);
        campaigns[name] = campaigns[name] || { partecipato: false, missioni: '' };
        if (isBool) campaigns[name].partecipato = true;
        else campaigns[name].missioni = value;
        return;
      }

      if (isBool) {
        honours.push(header);
        return;
      }

      if (PROFILE_COLUMNS.some(col => normalize(col) === normalize(header))) {
        profile.push([header, value]);
        return;
      }

      if (/^(missioni|addestrament|raduni)/i.test(header)) {
        activity.push([header, value]);
        return;
      }

      other.push([header, value]);
    });

    /* Profilo nell'ordine di PROFILE_COLUMNS */
    profile.sort((a, b) =>
      PROFILE_COLUMNS.findIndex(c => normalize(c) === normalize(a[0])) -
      PROFILE_COLUMNS.findIndex(c => normalize(c) === normalize(b[0]))
    );

    const campaignRows = Object.entries(campaigns)
      .map(([name, c]) => logRow(
        name,
        c.missioni
          ? `${c.missioni} ${c.missioni === '1' ? 'missione' : 'missioni'}`
          : 'Partecipato'
      ))
      .join('');

    const honoursBody = honours.length
      ? `<ul class="logbook-honours">${honours
          .map(h => `<li>${escapeHTML(h)}</li>`)
          .join('')}</ul>`
      : '';

    const html = [
      logPanel('Profilo', profile.map(([h, v]) => logRow(h, v)).join('')),
      logPanel('Attività di Squadriglia', activity.map(([h, v]) => logRow(h, v)).join('')),
      logPanel('Campagne', campaignRows),
      logPanel('Altre Statistiche', other.map(([h, v]) => logRow(h, v)).join('')),
      logPanel('Riconoscimenti e Incarichi', honoursBody, 'logbook-panel-wide')
    ].join('');

    pilotStats.innerHTML =
      html || '<p class="muted">Nessuna statistica disponibile.</p>';
  }


  /* ----------------------------------------------------------
     4b. STATISTICHE DI VOLO (foglio VoliDCS)
     Una riga per pilota e per missione, importata dal portale
     admin dai file dello script FDStats.lua del server DCS.
     Qui si sommano le righe del pilota.
     ---------------------------------------------------------- */

  /* Nomi leggibili dei velivoli DCS più comuni (il resto resta
     com'è nel file, es. "Mirage-F1EE") */
  const AIRCRAFT_NAMES = {
    'F-16C_50': 'F-16C Viper',
    'FA-18C_hornet': 'F/A-18C Hornet',
    'F-14B': 'F-14B Tomcat',
    'F-14A-135-GR': 'F-14A Tomcat',
    'F-15ESE': 'F-15E Strike Eagle',
    'F-15C': 'F-15C Eagle',
    'A-10C_2': 'A-10C II Warthog',
    'A-10C': 'A-10C Warthog',
    'AV8BNA': 'AV-8B Harrier',
    'AJS37': 'AJS-37 Viggen',
    'M-2000C': 'Mirage 2000C',
    'JF-17': 'JF-17 Thunder',
    'F-5E-3': 'F-5E Tiger II',
    'F-4E-45MC': 'F-4E Phantom II',
    'MiG-29A': 'MiG-29A',
    'Su-25T': 'Su-25T',
    'AH-64D_BLK_II': 'AH-64D Apache',
    'Ka-50_3': 'Ka-50 Black Shark',
    'Mi-24P': 'Mi-24P Hind',
    'Mi-8MT': 'Mi-8MTV2',
    'UH-1H': 'UH-1H Huey',
    'OH58D': 'OH-58D Kiowa',
    'CH-47Fbl1': 'CH-47F Chinook',
    'SA342M': 'SA342 Gazelle',
    'P-51D': 'P-51D Mustang',
    'P-51D-30-NA': 'P-51D Mustang',
    'MosquitoFBMkVI': 'Mosquito FB VI',
    'SpitfireLFMkIX': 'Spitfire LF Mk IX',
    'FW-190D9': 'Fw 190 D-9',
    'Bf-109K-4': 'Bf 109 K-4',
    'TF-51D': 'TF-51D Mustang',
    'L-39C': 'L-39C Albatros',
    'C-101CC': 'C-101CC Aviojet'
  };

  /* Pagine del logbook di volo. "label" è anche il nome della
     statistica usabile nel foglio RegoleMedaglie. */
  const FLIGHT_GROUPS = [
    {
      title: 'Registro Voli',
      items: [
        { label: 'Ore di Volo',         key: 'Ore di volo', hours: true },
        { label: 'Missioni Registrate', key: '_missioni' },
        { label: 'Sortite',             key: 'Sortite' },
        { label: 'Decolli',             key: 'Decolli' },
        { label: 'Atterraggi',          key: 'Atterraggi' },
        { label: 'Appontaggi',          key: 'Appontaggi' }
      ]
    },
    {
      title: 'Rifornimento in Volo',
      items: [
        { label: 'Rifornimenti in Volo', key: 'Rifornimenti in volo' },
        { label: 'Contatti Tanker',      key: 'Contatti tanker' },
        { label: 'Tempo al Tanker',      key: 'Minuti al tanker', minutes: true }
      ]
    },
    {
      title: 'Combattimento',
      items: [
        { label: 'Aerei Abbattuti',          key: 'Kill aerei' },
        { label: 'Elicotteri Abbattuti',     key: 'Kill elicotteri' },
        { label: 'Mezzi di Terra Distrutti', key: 'Kill terra' },
        { label: 'Navi Affondate',           key: 'Kill navi' },
        { label: 'Strutture Distrutte',      key: 'Kill strutture' },
        { label: 'Vittorie PvP',             key: 'Kill PvP' }
      ]
    },
    {
      title: 'Perdite',
      items: [
        { label: 'Abbattimenti Subiti', key: 'Morti' },
        { label: 'Eiezioni',            key: 'Eiezioni' },
        { label: 'Schianti',            key: 'Schianti' }
      ]
    }
  ];

  const FLIGHT_ITEMS = FLIGHT_GROUPS.flatMap(group => group.items);

  function formatFlightHours(hours) {
    const minutes = Math.round(hours * 60);
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (!h) return `${m}m`;
    return m ? `${h}h ${String(m).padStart(2, '0')}m` : `${h}h`;
  }

  /* Somma le righe VoliDCS del pilota: { totals, aircraft, latest } */
  /* "20/12/2026" -> numero confrontabile (20261220) */
  function dateKey(value) {
    const m = String(value || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m ? Number(m[3]) * 10000 + Number(m[2]) * 100 + Number(m[1]) : 0;
  }

  /* Data della prima missione registrata in assoluto (tutti i piloti) */
  function firstRecordedDate(flightRows) {
    return flightRows
      .map(row => String(row.Data || '').trim())
      .filter(date => dateKey(date))
      .sort((a, b) => dateKey(a) - dateKey(b))[0] || '';
  }

  function sumFlightStats(flightRows) {
    const rows = flightRows.filter(
      row => normalize(row.Pilota) === normalize(selectedPilot)
    );

    if (!rows.length) return null;

    const totals = { _missioni: new Set(rows.map(row => row.MissionID)).size };
    const aircraft = {};

    FLIGHT_ITEMS.forEach(item => {
      if (item.key.startsWith('_')) return;
      totals[item.key] = rows.reduce((sum, row) => sum + toNumber(row[item.key]), 0);
    });

    rows.forEach(row => {
      String(row.Velivoli || '').split(';').forEach(entry => {
        const [type, hours] = entry.split('=');
        if (!type || !type.trim()) return;
        const name = AIRCRAFT_NAMES[type.trim()] || type.trim();
        aircraft[name] = (aircraft[name] || 0) + toNumber(hours);
      });
    });

    const latest = rows
      .slice()
      .sort((a, b) => String(b.MissionID).localeCompare(String(a.MissionID)))[0];

    const hasTacview = rows.some(row => normalize(row.Fonte) === 'tacview');

    return { totals, aircraft, latest, hasTacview, since: firstRecordedDate(flightRows) };
  }

  function renderFlightStats(summary) {
    const section = document.getElementById('flightStatsSection');
    const log = document.getElementById('pilotFlightLog');
    const note = document.getElementById('flightStatsNote');

    if (!section || !log || !summary) return;

    const groupsHtml = FLIGHT_GROUPS.map(group => {
      const rows = group.items.map(item => {
        const value = summary.totals[item.key] || 0;
        let text = String(Math.round(value));
        if (item.hours) text = formatFlightHours(value);
        if (item.minutes) text = formatFlightHours(value / 60);

        return logRow(item.label, text, value ? '' : 'is-zero');
      }).join('');

      return logPanel(group.title, rows);
    }).join('');

    const aircraftRows = Object.entries(summary.aircraft)
      .filter(([, hours]) => hours > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([name, hours]) => logRow(name, formatFlightHours(hours)))
      .join('');

    log.innerHTML = groupsHtml + logPanel('Velivoli Utilizzati', aircraftRows);

    if (note && summary.latest) {
      const missione = summary.latest.Missione ? ` — ${summary.latest.Missione}` : '';
      const source = summary.hasTacview
        ? 'Registrate dal server DCS della squadriglia e dai Tacview delle missioni su altri server (kill e perdite da Tacview sono stime). '
        : 'Registrate automaticamente dal server DCS della squadriglia. ';
      const since = summary.since ? `Dati raccolti dal ${summary.since}. ` : '';
      note.textContent = source + since + `Ultima missione: ${summary.latest.Data || ''}${missione}.`;
    }

    section.hidden = false;
  }

  /* Aggiunge i totali di volo come colonne "virtuali" della riga del
     pilota, così il foglio RegoleMedaglie può usarli come statistiche
     (es. regola NUM su "Ore di Volo" o "Appontaggi") */
  function withFlightColumns(statsRows, pilotRow, summary) {
    if (!summary) return { statsRows, pilotRow };

    const items = FLIGHT_ITEMS.filter(item => !item.key.startsWith('_'));
    const headers = (statsRows[0] || []).concat(items.map(item => item.label));
    const row = pilotRow.concat(
      items.map(item => String(Math.round(summary.totals[item.key] * 100) / 100))
    );

    return { statsRows: [headers].concat(statsRows.slice(1)), pilotRow: row };
  }


  /* ----------------------------------------------------------
     5. MEDAGLIERE
     ---------------------------------------------------------- */

  /* Medaglie con logica dedicata (non seguono le regole generiche) */
  const SPECIAL_MEDALS = ['FCR_VET', 'ASTRA', 'ASTRA_MAJ'];

  /* "Per Aspera ad Astra": soglia minima di altitudine */
  const ASTRA_STAT = 'Record Altitudine di Squadriglia';
  const ASTRA_MIN_ALTITUDE = 65000;

  /* Limiti di visualizzazione sulla divisa */
  const MAX_RIBBONS = 20;
  const MAX_BADGES  = 3;
  const MAX_WINGS   = 1;
  const MAX_PLATES  = 4;

  /* Rack nastrini: righe basse da 3, righe alte (bavero) da 2 */
  const LOWER_ROWS = 5;
  const LOWER_ROW_SIZE = 3;
  const UPPER_ROW_SIZE = 2;


  function toNumber(value) {
    const number = Number(String(value || '').replace(',', '.'));
    return isNaN(number) ? 0 : number;
  }

  function isTrue(value) {
    return ['TRUE', 'VERO'].includes(String(value || '').trim().toUpperCase());
  }


  /* ---------- 5a. Regole dal foglio RegoleMedaglie ----------
     Colonne:
       A med                 codice medaglia (es. FCR, FCR_VET, ASTRA)
       B statistica          nome della colonna nel foglio Statistiche
       C tipo                BOOL / TESTO / NUM, con eventuali suffissi
                             BADGE (abilitazione), WINGS (brevetto)
                             o TARGA (targhetta sul taschino destro)
       D valore              valore atteso / soglia numerica
       F img                 immagine del nastrino
       G descrizione         testo del popup
       H immagineDettaglio   immagine extra nel popup
       I titolo              titolo del popup
       K regolamento         come si ottiene (uguale su tutte le righe
                             della stessa medaglia)
       L ritirata            SI = tolta dal medagliere
       M imgTarga            immagine della targhetta (facoltativa:
                             senza, si scrive il titolo)
  ------------------------------------------------------------ */

  function parseMedalRules(rulesRows) {
    return rulesRows.slice(1).map(row => ({
      med:               String(row[0] || '').trim(),
      statistica:        String(row[1] || '').trim(),
      tipo:              String(row[2] || '').trim().toUpperCase(),
      valore:            String(row[3] || '').trim(),
      img:               String(row[5] || '').trim(),
      descrizione:       String(row[6] || '').trim(),
      immagineDettaglio: String(row[7] || '').trim(),
      titolo:            String(row[8] || '').trim(),
      regolamento:       String(row[10] || '').trim(),
      ritirata:          ['si', 'sì', 'true', 'vero', 'x'].includes(normalize(row[11])),
      imgTarga:          String(row[12] || '').trim()
    }))
      .filter(rule => !rule.ritirata);
  }


  /* Una targhetta può non avere immagine: si disegna col titolo */
  function canShow(rule) {
    return !!rule.img || rule.tipo.includes('TARGA');
  }


  /* ---------- 5b. Assegnazione medaglie ----------
     Restituisce l'elenco ordinato delle medaglie guadagnate:
       1. FCR Veterano (in testa)
       2. regole BOOL / TESTO, nell'ordine del foglio
       3. regole NUM: solo il livello più alto per statistica
       4. Per Aspera ad Astra

     ATTENZIONE: la stessa logica è copiata in admin/AppsScript.gs
     (computeMedalsForPilot) per gli annunci su Discord: se si
     cambia qui, va cambiata anche lì.
  ------------------------------------------------ */

  function computeEarnedMedals(statsRows, rules, pilotRow) {

    const headers = statsRows[0] || [];

    /* Legge una statistica usando il NOME dell'intestazione */
    const valStat = (headerName, row = pilotRow) =>
      getCellByHeader(headers, row, headerName);

    const hasStat = headerName =>
      headers.some(header => normalize(header) === normalize(headerName));


    /* Avviso in console se RegoleMedaglie cita una colonna
       che non esiste nel foglio Statistiche */
    const missingStats = [
      ...new Set(
        rules
          .filter(rule => !rule.tipo.includes('BADGE'))
          .map(rule => rule.statistica)
          .filter(statistica => statistica && !hasStat(statistica))
      )
    ];

    if (missingStats.length) {
      console.warn('Statistiche medaglie non trovate:', missingStats);
    }


    const medals = [];


    /* FCR Veterano: livello FCR + almeno 4 anni di attività */
    const isVet =
      normalize(valStat('Livello Pilota')) === 'fcr' &&
      toNumber(valStat('Anni di Attività')) >= 4;


    /* Abilitazioni velivoli del pilota (usate dai badge TESTO_BADGE) */
    const pilotAircraftQualifications = [
      valStat('Aereo Principale'),
      valStat('Aereo Secondario'),
      valStat('Aereo WW2')
    ]
      .map(value => String(value || '').trim())
      .filter(Boolean);


    /* --- Regole BOOL e TESTO --- */
    rules.forEach(rule => {

      if (!rule.med || !canShow(rule) || !rule.statistica) return;

      if (SPECIAL_MEDALS.includes(rule.med)) return;

      if (!rule.tipo.includes('BOOL') && !rule.tipo.includes('TESTO')) return;

      /* Il veterano non mostra anche il normale nastrino FCR */
      if (rule.med === 'FCR' && isVet) return;

      const dato = valStat(rule.statistica);

      /* BOOL: la statistica deve essere TRUE / VERO */
      if (rule.tipo.includes('BOOL') && isTrue(dato)) {
        medals.push(rule);
      }

      if (rule.tipo.includes('TESTO')) {

        if (rule.tipo.includes('BADGE')) {
          /* Badge abilitazione: il velivolo della regola deve essere
             fra Aereo Principale, Secondario o WW2 del pilota */
          const hasQualification = pilotAircraftQualifications.some(
            aircraft => normalize(aircraft) === normalize(rule.valore)
          );

          if (hasQualification) {
            medals.push(rule);
          }

        } else if (normalize(dato) === normalize(rule.valore)) {
          /* TESTO normale: la statistica deve avere il valore indicato */
          medals.push(rule);
        }
      }
    });


    /* --- FCR Veterano (in testa all'elenco) --- */
    if (isVet) {
      const fcrVet = rules.find(rule => rule.med === 'FCR_VET');

      if (fcrVet && canShow(fcrVet)) {
        medals.unshift(fcrVet);
      }
    }


    /* --- Regole NUM ---
       Per ogni statistica numerica si assegna solo il livello
       più alto raggiunto (valore della regola <= valore del pilota). */
    const numericStats = [
      ...new Set(
        rules
          .filter(rule => rule.statistica && rule.tipo.includes('NUM'))
          .map(rule => rule.statistica)
      )
    ];

    numericStats.forEach(statistica => {

      const value = toNumber(valStat(statistica));

      const candidates = rules
        .filter(rule =>
          normalize(rule.statistica) === normalize(statistica) &&
          rule.tipo.includes('NUM') &&
          toNumber(rule.valore) <= value
        )
        .sort((a, b) => toNumber(b.valore) - toNumber(a.valore));

      if (candidates[0] && canShow(candidates[0])) {
        medals.push(candidates[0]);
      }
    });


    /* --- Per Aspera ad Astra ---
       Altitudine >= 65.000: ASTRA_MAJ al detentore del record
       di squadriglia, ASTRA a tutti gli altri. */
    const astraValue = toNumber(valStat(ASTRA_STAT));

    const allAstraValues = statsRows
      .slice(1)
      .map(row => toNumber(valStat(ASTRA_STAT, row)))
      .filter(value => value > 0);

    const maxAstraValue = allAstraValues.length
      ? Math.max(...allAstraValues)
      : 0;

    if (astraValue >= ASTRA_MIN_ALTITUDE) {
      const astraCode = astraValue === maxAstraValue ? 'ASTRA_MAJ' : 'ASTRA';
      const astraRule = rules.find(rule => rule.med === astraCode);

      if (astraRule && canShow(astraRule)) {
        medals.push(astraRule);
      }
    }

    return medals;
  }


  /* ---------- 5c. Rendering sulla divisa ---------- */

  /* Dati letti dal popup (setupRibbonPopup) */
  function medalPopupData(rule, imageUrl) {
    return `
        data-title="${escapeHTML(rule.titolo || rule.med || '')}"
        data-description="${escapeHTML(rule.descrizione || '')}"
        data-rules="${escapeHTML(rule.regolamento || '')}"
        data-image="${escapeHTML(imageUrl)}"
        data-extra="${escapeHTML(safeAssetUrl(rule.immagineDettaglio))}"`;
  }

  /* <img> cliccabile che apre il popup del nastrino */
  function medalImageHTML(rule, extraClass, image = rule.img) {
    const imageUrl = safeAssetUrl(image);

    return `<img
        src="${escapeHTML(imageUrl)}"
        alt="${escapeHTML(rule.med || '')}"
        class="${extraClass}"
        ${medalPopupData(rule, imageUrl)}
        loading="lazy"
        decoding="async">`;
  }

  /* Solo le medaglie con un'immagine valida, dopo il limite */
  function visibleOnly(rules, max) {
    return rules
      .slice(0, max)
      .filter(rule => safeAssetUrl(rule.img));
  }


  /*
   * Numero di nastrini per riga, dall'alto verso il basso.
   *
   * - Fino a 15 nastrini: righe da 3; l'eventuale riga
   *   incompleta sta in cima (centrata).
   * - Oltre 15: le 5 righe basse sono piene (3 ciascuna),
   *   i nastrini in più salgono verso il bavero in righe
   *   da 2 (allineate a destra), con la riga incompleta in cima.
   */
  function getRibbonRowCounts(total) {
    const lowerCapacity = LOWER_ROWS * LOWER_ROW_SIZE;
    const rowCounts = [];

    if (total <= lowerCapacity) {
      const remainder = total % LOWER_ROW_SIZE;

      if (remainder > 0) rowCounts.push(remainder);

      for (let i = 0; i < Math.floor(total / LOWER_ROW_SIZE); i++) {
        rowCounts.push(LOWER_ROW_SIZE);
      }

    } else {
      const upperCount = total - lowerCapacity;

      if (upperCount % UPPER_ROW_SIZE > 0) rowCounts.push(1);

      for (let i = 0; i < Math.floor(upperCount / UPPER_ROW_SIZE); i++) {
        rowCounts.push(UPPER_ROW_SIZE);
      }

      for (let i = 0; i < LOWER_ROWS; i++) {
        rowCounts.push(LOWER_ROW_SIZE);
      }
    }

    return rowCounts;
  }


  function renderWings(wings) {
    if (!pilotWingsElement) return;

    const visibleWings = visibleOnly(wings, MAX_WINGS);

    if (visibleWings.length) {
      pilotWingsElement.innerHTML = `
      ${medalImageHTML(visibleWings[0], 'ribbon-clickable pilot-wings-image')}
    `;
      pilotWingsElement.hidden = false;

    } else {
      pilotWingsElement.innerHTML = '';
      pilotWingsElement.hidden = true;
    }
  }


  function renderBadges(badges) {
    if (!pilotBadges) return;

    const visibleBadges = visibleOnly(badges, MAX_BADGES);

    pilotBadges.innerHTML = visibleBadges
      .map(rule => `
    <div class="qualification-badge-slot">
      ${medalImageHTML(rule, 'ribbon-clickable qualification-badge')}
    </div>
  `)
      .join('');

    pilotBadges.hidden = visibleBadges.length === 0;
  }


  /* Testo inciso su una targhetta, rimpicciolito finché ci sta.
     I testi lunghi vanno su due righe. */
  function plateSVG(value, width, height, maxFont) {
    const text = String(value || '').trim().toUpperCase();
    let lines = [text];

    if (text.length > 18 && text.includes(' ')) {
      const spaces = [...text.matchAll(/ /g)].map(match => match.index);
      const middle = text.length / 2;
      const cut = spaces.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0];
      lines = [text.slice(0, cut), text.slice(cut + 1)];
    }

    const longest = Math.max(1, ...lines.map(line => line.length));
    const size = Math.min(maxFont, (width - 8) / (longest * 0.76), (height - 3) / (lines.length * 1.05));

    const rows = lines.map((line, index) => {
      const y = height / 2 + (index - (lines.length - 1) / 2) * size * 1.12 + size * 0.36;
      return `<text x="${width / 2}" y="${y.toFixed(2)}" font-size="${size.toFixed(2)}" text-anchor="middle">${escapeHTML(line)}</text>`;
    }).join('');

    return `<svg viewBox="0 0 ${width} ${height}" aria-hidden="true">${rows}</svg>`;
  }


  /* Targhetta col soprannome, sotto il brevetto. Le parti fra
     parentesi non si incidono: "Chill(Marco97)" -> CHILL */
  function renderNameplate() {
    if (!pilotNameplate) return;

    const nickname = selectedPilot.replace(/\(.*?\)/g, '').trim() || selectedPilot;
    pilotNameplate.innerHTML = plateSVG(nickname, 84, 13, 8.5);
    pilotNameplate.setAttribute('aria-label', 'Targhetta: ' + nickname);
    pilotNameplate.hidden = false;
  }


  /* Targhette brevetto sul taschino destro */
  function renderPlates(plates) {
    if (!pilotPlates) return;

    const visible = plates.slice(0, MAX_PLATES);

    /* Le targhette di solo testo sono alte 18; le immagini si dividono
       lo spazio che resta sul taschino, mantenendo le proporzioni */
    const images = visible.filter(rule => safeAssetUrl(rule.imgTarga)).length;
    const free = 84 - 3 * (visible.length - 1) - 18 * (visible.length - images);
    const imageHeight = images ? Math.max(18, Math.min(56, Math.floor(free / images))) : 18;
    pilotPlates.style.setProperty('--plate-image-height', imageHeight + 'px');

    pilotPlates.innerHTML = visible.map(rule => {
      if (safeAssetUrl(rule.imgTarga)) {
        return `<div class="pilot-plate-slot has-image">${medalImageHTML(rule, 'ribbon-clickable pilot-plate-image', rule.imgTarga)}</div>`;
      }

      const title = rule.titolo || rule.med;
      return `<div class="pilot-plate-slot">
        <div class="ribbon-clickable pilot-plate" role="button" tabindex="0" aria-label="${escapeHTML(title)}"
          ${medalPopupData(rule, '')}>${plateSVG(title, 84, 18, 6.5)}</div>
      </div>`;
    }).join('');

    pilotPlates.hidden = plates.length === 0;
  }


  function renderRibbonRack(ribbons) {
    const visibleMedals = visibleOnly(ribbons, MAX_RIBBONS);

    if (!visibleMedals.length) {
      pilotMedals.innerHTML = '';
      return;
    }

    const rowCounts = getRibbonRowCounts(visibleMedals.length);
    const rows = [];
    let index = 0;

    rowCounts.forEach((count, rowIndex) => {
      const rowMedals = visibleMedals.slice(index, index + count);

      /* Le righe sopra le 5 basse sono nella zona del bavero */
      const rowsBelow = rowCounts.length - rowIndex - 1;
      const alignmentClass = rowsBelow >= LOWER_ROWS
        ? 'ribbon-row-right'
        : 'ribbon-row-center';

      rows.push(`
        <div class="ribbon-row ribbon-count-${count} ${alignmentClass}">
          ${rowMedals.map(rule => `
    <div class="ribbon-slot">
      ${medalImageHTML(rule, 'ribbon-clickable')}
    </div>
  `).join('')}
        </div>
      `);

      index += count;
    });

    pilotMedals.innerHTML = rows.join('');
  }


  function renderMedals(statsRows, rulesRows, pilotRow) {
    if (!pilotMedals) return;

    const rules  = parseMedalRules(rulesRows);
    const medals = computeEarnedMedals(statsRows, rules, pilotRow);

    /* Separazione per tipo:
       - BADGE -> abilitazioni (sotto il rack)
       - WINGS -> brevetto (sopra il taschino)
       - TARGA -> targhette (sul taschino destro)
       - tutto il resto -> nastrini */
    const ribbons = medals.filter(
      rule => !['BADGE', 'WINGS', 'TARGA'].some(kind => rule.tipo.includes(kind))
    );
    const badges = medals.filter(rule => rule.tipo.includes('BADGE'));
    const wings  = medals.filter(rule => rule.tipo.includes('WINGS'));

    renderWings(wings);
    renderBadges(badges);
    renderPlates(medals.filter(rule => rule.tipo.includes('TARGA')));
    renderNameplate();
    renderRibbonRack(ribbons);
    setupRibbonPopup();
  }


  /* ---------- 5d. Popup nastrini ---------- */

  function setupRibbonPopup() {

    const ribbonModal            = document.getElementById('ribbonModal');
    const ribbonModalImage       = document.getElementById('ribbonModalImage');
    const ribbonModalTitle       = document.getElementById('ribbonModalTitle');
    const ribbonModalDescription = document.getElementById('ribbonModalDescription');
    const ribbonModalExtraImage  = document.getElementById('ribbonModalExtraImage');
    const ribbonModalRules       = document.getElementById('ribbonModalRules');
    const ribbonModalRulesText   = document.getElementById('ribbonModalRulesText');
    const closeRibbonModal       = document.getElementById('closeRibbonModal');

    document.querySelectorAll('.ribbon-clickable').forEach(ribbon => {
      ribbon.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          ribbon.click();
        }
      });

      ribbon.addEventListener('click', () => {

        if (
          !ribbonModal ||
          !ribbonModalImage ||
          !ribbonModalTitle ||
          !ribbonModalDescription ||
          !ribbonModalExtraImage
        ) {
          return;
        }

        ribbonModalImage.src = ribbon.dataset.image || '';
        ribbonModalImage.style.display = ribbon.dataset.image ? '' : 'none';
        ribbonModalTitle.textContent = ribbon.dataset.title || '';
        ribbonModalDescription.textContent = ribbon.dataset.description || '';

        if (ribbonModalRules && ribbonModalRulesText) {
          ribbonModalRulesText.textContent = ribbon.dataset.rules || '';
          ribbonModalRules.hidden = !ribbon.dataset.rules;
        }

        if (ribbon.dataset.extra) {
          ribbonModalExtraImage.src = ribbon.dataset.extra;
          ribbonModalExtraImage.style.display = 'block';
        } else {
          ribbonModalExtraImage.src = '';
          ribbonModalExtraImage.style.display = 'none';
        }

        ribbonModal.hidden = false;
      });
    });

    if (closeRibbonModal && ribbonModal) {
      closeRibbonModal.onclick = () => {
        ribbonModal.hidden = true;
      };

      ribbonModal.onclick = event => {
        if (event.target === ribbonModal) {
          ribbonModal.hidden = true;
        }
      };
    }
  }


  /* ----------------------------------------------------------
     6. AVVIO
     ---------------------------------------------------------- */

  function showLoadError(message) {
    pilotStats.innerHTML = message;

    if (pilotMedals) {
      pilotMedals.innerHTML =
        '<p class="muted">Medagliere non disponibile.</p>';
    }
  }


  async function initPilotPage() {
    try {
      /* Un'unica richiesta Statistiche, usata da stats e medaglie.
         Le statistiche di volo sono facoltative: se il foglio non
         esiste ancora la pagina funziona come prima. */
      const [statsRows, rulesRows, flightRows] = await Promise.all([
        loadSheet(SHEETS.stats),
        loadSheet(SHEETS.medalRules),
        fetch(SHEETS.flights)
          .then(response => (response.ok ? response.json() : []))
          .then(data => (Array.isArray(data) ? data : []))
          .catch(() => [])
      ]);

      const headers = statsRows[0] || [];

      const pilotRow = statsRows
        .slice(1)
        .find(row => normalize(row[0]) === normalize(selectedPilot));

      if (!pilotRow) {
        showLoadError(
          '<p class="muted">Statistiche non trovate per questo pilota.</p>'
        );
        return;
      }

      renderPilotStats(headers, pilotRow);

      const flightSummary = sumFlightStats(flightRows);
      renderFlightStats(flightSummary);

      const medalData = withFlightColumns(statsRows, pilotRow, flightSummary);
      renderMedals(medalData.statsRows, rulesRows, medalData.pilotRow);

      /* Foto e sfondo si caricano a parte, senza bloccare le statistiche */
      loadPilotVisuals(pilotRow);

    } catch (error) {
      console.error('Errore pagina pilota:', error);

      showLoadError(`<p class="muted">${escapeHTML(error.message)}</p>`);
    }
  }


  initPilotPage();
});
