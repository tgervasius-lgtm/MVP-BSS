# Korištenje odobrenih prekovremenih

Tomislav je 5.12.2026. odobrio ugradnju korištenja prekovremenih uz postojeće zahtjeve, provjere i spajanje provjerenog kandidata u glavnu granu.

- Administrator knjiži dokumentirano odobrenje referencom, minutama i načinom obračuna. Samo odobrenje knjiženo za slobodno vrijeme povećava konto. Referenca je jedinstvena za radnika unutar firme. Zabilježena isplata ostaje vidljiva u povijesti.
- Radnik može zatražiti sate i minute za jedan datum ili pune radne dane. Poslužitelj izračunava cijenu dana prema planiranoj smjeni, uz postojeća pravila radnih dana i blagdana. Zahtjev čuva točne minute.
- Zahtjev rezervira minute dok je na čekanju. Voditelj u svojem opsegu ili administrator odobrenjem umanjuje saldo. Odbijanje ili poništavanje zahtjeva oslobađa rezervaciju. Ovlašteni opoziv odobrenja vraća minute uz razlog i audit dok je razdoblje otvoreno.
- Konto od 12 sati nakon odobrenja smjene od 8 sati ima 4 sata salda. Dva paralelna zahtjeva ne mogu rezervirati iste minute.
- Djelomična odsutnost u izvještaju prikazuje minute. Puna smjena ulazi u isti tok odobrenih odsutnosti. Odluke čuvaju ranije zapise i ovlasti.

Migracija 023 postojećim zahtjevima ostavlja prazno polje za minute. Povrat migracije dopušten je dok nema knjiženja ni zahtjeva prekovremenih. Knjiženja čuvaju referencu i iznos, a odluke ostaju u audit tragu. Isplatni sustav knjiži svoju isplatu izvan ovog toka. BSS prihvaća jednu dispoziciju po istom odobrenju.
