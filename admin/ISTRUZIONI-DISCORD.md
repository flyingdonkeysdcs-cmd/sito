# Annunci delle medaglie su Discord

Quando un pilota ottiene una medaglia, un'abilitazione o un brevetto nuovi (secondo le regole del foglio **RegoleMedaglie**), sul canale Discord scelto compare un messaggio:

> @PILOTA @CADETTO
> **PorcoRosso86** ha ottenuto la medaglia **Raduni Ufficiali**!

con titolo e descrizione della medaglia, il **nastrino** come miniatura, l'**immagine della medaglia** in grande e il link alla pagina del pilota.

## Quando parte il controllo

- Subito dopo ogni salvataggio dal portale admin che può far guadagnare medaglie: roster, presenze, regole medaglie, statistiche di volo.
- Una volta all'ora, per le modifiche fatte a mano direttamente nel foglio Google.

Le medaglie vengono calcolate con le **stesse regole della pagina pilota** (anche FCR Veterano, Per Aspera ad Astra e i totali di volo). Ogni medaglia viene annunciata **una sola volta** per pilota: il foglio `MedaglieAnnunciate` tiene traccia di cosa è già stato annunciato.

**Al primo avvio** il foglio viene riempito con le medaglie che i piloti hanno già, **senza annunciarle**, così il canale non si riempie di vecchie medaglie.

## Attivazione (una volta sola)

### 1. Crea il webhook su Discord

1. Sul tuo server Discord: **Impostazioni server → Integrazioni → Webhook → Nuovo webhook**.
2. Dagli un nome (es. "Flying Donkeys") e scegli il **canale** dove pubblicare gli annunci.
3. Clicca **Copia URL webhook**.

L'URL del webhook è una chiave: chi lo ha può scrivere nel canale. **Non incollarlo in chat, su GitHub o nel sito**, solo nelle proprietà dello script (passo 3).

### 2. Aggiorna il codice Apps Script

Copia tutto `admin/AppsScript.gs` nell'editor Apps Script del foglio (Estensioni → Apps Script), salva, poi **Esegui il deployment → Gestisci deployment → modifica → Nuova versione → Esegui il deployment**.

### 3. Salva l'URL del webhook

Nell'editor Apps Script: **Impostazioni progetto** (icona a ingranaggio) → **Proprietà dello script** → **Aggiungi proprietà dello script**:

- Proprietà: `DISCORD_WEBHOOK_URL`
- Valore: l'URL copiato al passo 1

Salva.

### 4. Ruoli da taggare (PILOTA e CADETTO)

Gli annunci taggano i ruoli indicati. Discord li vuole come **ID numerici**, non come nome:

1. Su Discord: **Impostazioni utente → Avanzate → Modalità sviluppatore** attiva.
2. **Impostazioni server → Ruoli**: clic destro sul ruolo **PILOTA** → **Copia ID ruolo**. Fai lo stesso per **CADETTO**.
3. Nell'editor Apps Script, **Proprietà dello script** → aggiungi:
   - Proprietà: `DISCORD_ROLE_IDS`
   - Valore: i due ID separati da una virgola, es. `123456789012345678, 234567890123456789`

Gli ID dei ruoli non sono segreti: puoi anche mandarmeli in chat. Per smettere di taggare basta cancellare la proprietà; per aggiungere un ruolo basta aggiungere il suo ID.

### 5. Prova e attiva

Nell'editor, scegli la funzione dal menu a tendina in alto e premi **Esegui**:

1. `testDiscordWebhook`: manda un messaggio di prova nel canale, **senza taggare** nessuno. La prima volta Google chiede di autorizzare lo script a collegarsi a servizi esterni e a creare attivatori: conferma.
   Se vuoi provare anche i tag (arriverà una notifica a tutti i piloti e cadetti), usa `testDiscordWebhookWithRoles`.
2. `installMedalTrigger`: attiva il controllo orario e fa il primo avvio (registra le medaglie attuali senza annunciarle).

Da qui in poi è tutto automatico.

## Altre funzioni utili

- `previewMedalAnnouncements`: mostra nel log cosa verrebbe annunciato al prossimo controllo, senza inviare niente.
- Per **non annunciare** una medaglia, aggiungi a mano una riga nel foglio `MedaglieAnnunciate` con pilota e codice medaglia (colonna A di RegoleMedaglie).
- Per **riannunciare** una medaglia, cancella la sua riga da `MedaglieAnnunciate`.
- Per **sospendere** gli annunci, elimina la proprietà `DISCORD_WEBHOOK_URL`.
- Se il webhook non riesce a taggare un ruolo, controlla in Discord che il ruolo sia **menzionabile**, oppure che il canale permetta ai webhook di menzionare i ruoli.

Se in un controllo ci sono più di 15 medaglie nuove (per esempio dopo aver aggiunto una regola che molti piloti già soddisfano), le prime 15 vengono annunciate subito e le altre al controllo successivo, per rispettare i limiti di Discord.

## Se si cambia la logica delle medaglie

Il calcolo è scritto due volte: in `pilota.js` (sezione 5b, per la divisa sul sito) e in `admin/AppsScript.gs` (`computeMedalsForPilot`, per gli annunci). Le **regole** del foglio valgono per entrambi senza toccare il codice; solo se si cambia il **modo** di calcolarle (medaglie speciali come FCR Veterano o Astra) vanno aggiornati tutti e due.

## Se si cambiano le regole dal portale

Cambiare soglie, codici o livelli di una medaglia esistente **non fa partire annunci**: i livelli che ne risultano vengono registrati come "regola modificata", e quelli che un pilota non ha più tornano annunciabili per quando li raggiungerà davvero. Una medaglia nuova viene invece annunciata a chi la possiede già. Se le soglie si cambiano a mano nel foglio questa protezione non c'è.
