# Statistiche di volo dal server DCS

Le ore di volo, i decolli, gli atterraggi, gli appontaggi e le kill di ogni pilota vengono registrati sul server DCS da un piccolo script, caricati dal portale admin e mostrati nella pagina del pilota sul sito.

```
Server DCS (FDStats.lua) ──► file .json ──► Portale admin ──► foglio VoliDCS ──► pagina pilota
```

## 1. Installazione sul server (una volta sola)

1. **Chiedi il permesso** al proprietario del PC. Lo script non installa nulla e non apre connessioni: aggiunge un file nella cartella di DCS e scrive file di testo nella cartella `Logs`.
2. Copia `dcs-server/FDStats.lua` in:
   ```
   C:\Users\<utente>\Saved Games\<cartella del server>\Scripts\Hooks\FDStats.lua
   ```
   `<cartella del server>` è quella usata dal server dedicato: sul server della squadriglia è `DCS.dcs_serverrelease`. Se la cartella `Hooks` non esiste, creala.
3. Riavvia il server DCS.
4. Per controllare che lo script sia attivo, apri `Saved Games\<cartella del server>\Logs\dcs.log` e cerca la riga `FDSTATS ... FDStats v2 caricato`. All'avvio di ogni missione compare anche `Conteggio rifornimenti in volo attivo`.

**Aggiornamento alla v2 (rifornimenti in volo):** basta sostituire il file `FDStats.lua` con quello nuovo e riavviare il server. I dati già registrati restano validi.

Lo script funziona solo sul server: se un giocatore lo installa sul proprio PC per errore non fa nulla.

## 2. Dopo ogni serata di volo

1. Sul PC del server apri `Saved Games\<cartella del server>\Logs\FD-Stats\`.
   C'è un file `.json` per ogni missione, con data, ora e nome della missione (per esempio `2026-12-20_21-03-11_Op_Falco.json`).
2. Apri il **portale admin**, scheda **Statistiche volo**, e seleziona i file. Puoi selezionarne più di uno.
3. Controlla gli abbinamenti "Nome in gioco → Pilota roster":
   - i piloti già visti vengono riconosciuti dall'**UCID** (l'identificativo dell'account DCS), anche se cambiano nome in gioco;
   - quelli nuovi vengono proposti in base al nome; se il nome è diverso da quello del roster, sceglilo dal menu. Dalla volta dopo lo riconosce da solo;
   - gli ospiti lasciali su "non importare".
4. Premi **Importa missione**. Il sito si aggiorna subito.

Ricaricare lo stesso file non conta due volte i dati: li sostituisce. Una missione caricata per errore si elimina dalla tabella "Missioni importate".

Lo script salva il file ogni 5 minuti e alla chiusura della missione. Se il server si spegne all'improvviso, il portale segnala "missione non chiusa regolarmente": i dati arrivano all'ultimo salvataggio e il volo che era in corso in quel momento non viene contato.

## 2b. Missioni su altri server (Tacview)

Per le missioni giocate su server dove FDStats non c'è (JATF, eventi esterni…) si usa il **Tacview** registrato da uno dei piloti.

1. Nel portale, scheda **Statistiche volo**, seleziona il file Tacview (`.zip.acmi` o `.txt.acmi`). Il file viene letto nel browser, non viene caricato da nessuna parte. Un file da 20 MB richiede pochi secondi.
2. I piloti FD vengono riconosciuti dal nome anche con callsign e tag intorno (es. `SANDY 5-2 [FD] Bilico79`). Nell'elenco compaiono anche gli aerei AI e i piloti di altre squadriglie: lasciali su "non importare".
3. Premi **Importa missione**. Nel sito e nel portale la missione risulta con fonte **Tacview**.

Se due piloti caricano il Tacview della stessa missione, i dati vengono sostituiti, non sommati. Se nello stesso giorno esiste già una missione registrata dal server, il portale chiede conferma, per non contare due volte lo stesso volo.

**Precisione.** Il Tacview di DCS contiene solo le posizioni degli oggetti, quindi tutto viene dedotto dai movimenti:
- ore di volo, decolli, atterraggi e appontaggi sono affidabili;
- le kill sono attribuite a chi ha lanciato l'arma esplosa vicino al bersaglio poco prima che sparisse: qualcuna può mancare o essere sbagliata;
- un aereo sparito in quota conta come abbattuto, uno sparito vicino al suolo senza essere colpito come schianto; le eiezioni si riconoscono dal paracadute;
- un rifornimento viene contato quando un aereo resta per qualche secondo a meno di 35 m da un tanker (KC-135, KC-130, S-3B, IL-78…): i rifornimenti sono abbastanza affidabili, il numero di contatti è una stima.

## 3. Cosa viene registrato

| Dato | Come |
|---|---|
| Ore di volo | dal decollo all'atterraggio (o schianto, eiezione, morte, cambio slot). Con partenza già in volo (air start), dall'ingresso nello slot |
| Velivoli utilizzati | ore di volo divise per modulo |
| Sortite | ogni decollo (o air start) |
| Decolli / Atterraggi | eventi di DCS |
| Appontaggi | atterraggi su una nave (portaerei, LHA, ponti di volo) |
| Kill | divise in aerei, elicotteri, mezzi di terra, navi e strutture; "PvP" se la vittima era un giocatore |
| Morti, eiezioni, schianti | eventi di DCS |
| Rifornimenti in volo | ogni sessione al tanker; più contatti a meno di 5 minuti l'uno dall'altro contano come un solo rifornimento |
| Contatti tanker | ogni aggancio della sonda o del boom (evento di rifornimento di DCS) |
| Tempo al tanker | tempo totale passato agganciati |
| Fuoco amico | colpi o abbattimenti contro la propria coalizione (non contano come kill) |

## 4. Fogli Google

Al primo utilizzo il portale crea da solo due fogli:

- **VoliDCS**: una riga per pilota e per missione. Il sito somma le righe del pilota.
- **PilotiUCID**: abbinamento UCID → pilota del roster. Per correggere un abbinamento sbagliato, modifica la riga qui.

Il foglio Google è leggibile pubblicamente (il sito lo legge da lì), quindi anche gli UCID in PilotiUCID lo sono. Un UCID da solo non dà accesso all'account DCS.

## 5. Medaglie

I totali di volo si possono usare nel foglio **RegoleMedaglie** come qualsiasi altra statistica, con tipo `NUM`. Nomi delle statistiche disponibili:

`Ore di Volo`, `Sortite`, `Decolli`, `Atterraggi`, `Appontaggi`, `Aerei Abbattuti`, `Elicotteri Abbattuti`, `Mezzi di Terra Distrutti`, `Navi Affondate`, `Strutture Distrutte`, `Vittorie PvP`, `Abbattimenti Subiti`, `Eiezioni`, `Schianti`, `Rifornimenti in Volo`, `Contatti Tanker`, `Tempo al Tanker` (in minuti)

Per esempio, una regola `NUM` su `Appontaggi` con valore `50` assegna la medaglia dal cinquantesimo appontaggio.

## 6. Aggiornare il backend Apps Script

Le azioni delle statistiche (`getFlightStats`, `importFlightStats`, `deleteFlightMission`) sono in `admin/AppsScript.gs`. Ogni volta che il file cambia (per esempio con l'aggiunta della colonna "Fonte" per i Tacview):

1. copia tutto il file nell'editor Apps Script del foglio (Estensioni → Apps Script);
2. salva, poi **Esegui il deployment → Gestisci deployment → modifica → Nuova versione → Esegui il deployment**.

L'URL dell'app web resta lo stesso.
