# ☕ Caffè?

Webapp per il telefono con due tasti:

- **☕ Caffè?** – chiede a tutto il gruppo se vuole un caffè. Una richiesta alla volta: finché ce n'è una aperta il tasto è bloccato. Gli altri ricevono una notifica e rispondono 👍 Sì / 👎 No. Tu vedi in tempo reale "2 su 3" con i nomi di chi ha accettato e, quando dicono tutti sì, **Confermato ✅**.
- **✅ Pronto** – avvisa tutti che il caffè è pronto. Solo chi ha chiesto il caffè può premerlo.
- **✖ Annulla richiesta** – chi ha chiesto può ritirare la richiesta; gli altri vengono avvisati.

La tazza si riempie man mano che arrivano i sì e c'è la classifica di oggi.

**🍵 Tisana**: tocca la tazza (quando non ci sono richieste aperte) per passare dal caffè alla tisana e viceversa. Richieste, notifiche e "Pronto" usano la bevanda scelta; nelle statistiche c'è lo switch ☕ Caffè / 🍵 Tisana (su Firestore la tisana sta in `groups/{gruppo}-tisana`).

**📊 Statistiche**: tazze per giorno (ultimi 14), per settimana (ultime 12) e per mese (ultimi 12), con confronto col periodo prima, media, numero di "Pronto!", chi beve più caffè e a che ora si prende.
Una tazza = chi chiede + chi risponde sì (se la richiesta non è annullata). Un giro = una richiesta chiusa con "Pronto!".

### Storico condiviso (Firebase)

Con Firebase configurato, chi preme "Pronto!" salva il giro su Firestore (un documento per giorno in `groups/{gruppo}/days/{AAAA-MM-GG}`) e tutti vedono le stesse statistiche. Le regole di sicurezza sono in [`firestore.rules`](firestore.rules); la configurazione web va in `FIREBASE_CONFIG` dentro `index.html`.
Senza Firebase lo storico è salvato su ogni telefono e una volta al giorno i telefoni si scambiano i totali per giorno.

👉 **App:** https://dsaldamarco.github.io/caffe-pronto/

## Come si usa

1. Apri il link dal telefono e scrivi il tuo nome.
2. Installala: *Android/Chrome* → menu ⋮ → **Installa app**; *iPhone/Safari* → Condividi → **Aggiungi alla schermata Home** (su iPhone le notifiche funzionano solo dall'app installata).
3. Tocca **Attiva** per le notifiche.
4. Condividi lo stesso link con i colleghi: chi lo apre entra nel gruppo.

Per un gruppo separato aggiungi `?g=nome-gruppo` al link (es. `…/caffe-pronto/?g=ufficio-2`).

## Notifiche ad app chiusa

L'app non ha un server proprio: usa [ntfy.sh](https://ntfy.sh) (gratuito, senza account) per scambiare i messaggi in tempo reale. Le notifiche arrivano finché l'app è aperta o in background.
Per riceverle anche con l'app **chiusa**, installa l'app **ntfy** (Android / iOS) e iscriviti al canale indicato nell'app sotto *"Invita colleghi · notifiche ad app chiusa"*.

## Note

- I messaggi restano su ntfy.sh per 12 ore; una richiesta di caffè vale 30 minuti o finché qualcuno preme *Pronto*.
- Il "gruppo" è chi ha aperto l'app nelle ultime 12 ore.
- Il nome del canale fa da "password": chi lo conosce può leggere e scrivere. Non usarlo per cose riservate.

File: `index.html` (tutta l'app), `sw.js` (service worker), `manifest.webmanifest`, icone.

## Aggiornamenti

L'app installata carica sempre l'ultima versione dal sito quando viene riaperta: non serve reinstallarla.
Chi la tiene aperta vede la barra "✨ C'è una nuova versione · Aggiorna", e dopo l'aggiornamento compare il riquadro "Novità".
Per pubblicare una nuova versione: cambia `APP_VERSION` in `index.html`, metti lo stesso valore e l'elenco delle novità in `version.json`.

Unica eccezione su iPhone: icona e nome della schermata Home vengono copiati al momento dell'installazione; per vedere una nuova icona bisogna togliere l'app e aggiungerla di nuovo.

## Notifiche push

Il server delle notifiche è un Cloudflare Worker gratuito (cartella [`push-worker/`](push-worker/worker.js)): conserva le iscrizioni dei telefoni in Workers KV e invia notifiche Web Push cifrate, che arrivano anche ad app chiusa.
Pubblicazione: `cd push-worker && npx wrangler deploy`. Le chiavi VAPID sono segreti del Worker (`VAPID_PUBLIC`, `VAPID_PRIVATE`); la chiave pubblica è anche in `index.html`.
