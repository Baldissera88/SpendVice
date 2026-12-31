# SpendVice på iPhone: registrér Apple Pay-betalinger med en genvej

SpendVice findes ikke som iPhone-app. Den kører i Safari som en webside, og appen Genveje på
iPhonen kan åbne den med butik og beløb udfyldt, når du betaler med Apple Pay. Det kræver iOS 17
eller nyere.

Menunavnene er forskellige mellem iOS-versioner og sprog. Trinene beskriver, hvad du skal lede efter.

> **Vigtigt på iPhone:** Genvejen åbner **Safari**, og så vidt vi ved har en web-app på
> hjemmeskærmen sit eget lager, adskilt fra Safaris (det er ikke afprøvet på en iPhone). Brug
> derfor SpendVice i Safari sammen med genvejen, eller slå synkronisering til begge steder.

Et link udfylder kun købet: intet gemmes, før du trykker **Gem**.

## Det kan du forvente

- SpendVice **åbner på skærmen ved hver betaling**. En webside kan ikke køre i baggrunden.
- Apples betalingsudløser kører ind imellem ikke, eller kører forsinket. Sammenlign med banken nu og da.
- Kun **Apple Pay**-betalinger kommer med: ikke plastikkortet, kontanter, overførsler eller netkøb
  uden Apple Pay.
- En genvej åbner links i **Safari**, ikke i ikonet på hjemmeskærmen (se ovenfor).
- Safari kan slette det, en hjemmeside har gemt, hvis du ikke har brugt den i et stykke tid. Slå
  synkronisering til, eller gem en sikkerhedskopi nu og da (Indstillinger, Sikkerhedskopi).
- Linket indeholder butik og beløb. Delen efter `#` sendes ikke til nogen server, men den kan stå i
  Safaris historik.

## Føj SpendVice til hjemmeskærmen

1. Åbn i Safari den adresse, webudgaven er udgivet på (nedenfor skrevet `ADRESSE`; den slutter med
   en skråstreg).
2. Tryk på Del-knappen (en firkant med en pil opad).
3. Vælg punktet, der føjer siden til hjemmeskærmen, og bekræft.

Så vidt vi ved har dette ikon sine egne køb, medmindre synkronisering er slået til (se øverst).

## Lav automatiseringen

1. Åbn SpendVice i Safari én gang, og gør første skærm færdig.
2. Åbn appen **Genveje**, og gå til fanen **Automatisering**. Tilføj en ny automatisering.
3. Vælg udløseren for betaling med et kort i Wallet (hedder **Transaktion** eller **Wallet**).
4. Vælg de kort, den skal holde øje med, og lad den **køre med det samme** uden at spørge først.
5. Lav en ny, tom automatisering, og tilføj disse handlinger:
   1. **Tekst** med beløbet fra **Genvejens input**: tryk på variablen, og vælg **Beløb** (Amount).
   2. **URL-kod** (URL Encode) på den tekst.
   3. **Tekst** med **Forhandler** (Merchant) fra genvejens input, efterfulgt af endnu en **URL-kod**.
   4. **Tekst** med dette link, hvor de to kodede resultater sættes ind i stedet for ordene med
      store bogstaver:

      `ADRESSE#add?amount=BELØB&shop=BUTIK`

   5. **Åbn URL'er** på linket.
6. Betal et lille beløb med Apple Pay, og se, at SpendVice åbner med beløb og butik.

Uden URL-kodning kan et butiksnavn med `&` eller mellemrum blive skåret af.

## Linket

| Del | Betydning |
|---|---|
| `amount` | `45.50` eller `45,50`, også med valuta som `kr 45,50` |
| `shop` | butikkens navn, højst 60 tegn |
| `currency` | valgfri, fx `SEK`; ellers din hjemmevaluta |
| `note` | valgfri, højst 200 tegn |

`#add/cash?amount=…` registrerer en kontant betaling.
