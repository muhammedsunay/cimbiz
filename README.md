# Cımbız

YouTube ve Netflix altyazılarından İngilizce kelime öğrenmek için bir Chrome eklentisi. Bilmediğin kelimeye tıkla, anlamını gör, geçtiği cümleyle birlikte kaydet ve kartlarla tekrar et.

[English](#english)

![Altyazıda tıklanan kelimenin anlamı ekranda görünüyor](docs/gorseller/ekran-1.png)

## Özellikler

- **Tıkla ve kaydet:** Altyazıdaki kelimeye tıkladığında çevirisi görünür, kelime cümlesiyle birlikte kaydedilir.
- **Çift altyazı:** İngilizce altyazının çevirisi aynı anda gösterilir. Kutuyu istediğin yere sürükleyebilirsin.
- **Renkli altyazı:** Kaydettiğin kelimeler yeşil, yeni öğrendiklerin sarı görünür.
- **Aralıklı tekrar:** Kartlar Leitner yöntemiyle 1, 3, 7 ve 14 gün arayla yeniden sorulur.
- **Kelime sayfası:** Okunuş, telaffuz, eş ve zıt anlamlılar, örnek cümleler ve kendi notların.
- **Dışa aktarma:** Anki (CSV), PDF veya TXT.
- **Yedekleme:** Tüm verini tek dosyayla indirip başka bilgisayarda geri yükleyebilirsin.

Çeviri dilleri: Türkçe, Almanca, Fransızca, İspanyolca, İtalyanca, Rusça, Arapça, Azerbaycanca.

| Kelime sayfası | Tekrar kartları |
|---|---|
| ![Kelime listesi ve ayrıntı sayfası](docs/gorseller/ekran-2.png) | ![Tekrar kartı](docs/gorseller/ekran-3.png) |

## Kurulum

1. Bu sayfada **Code → Download ZIP** ile dosyaları indir ve klasöre çıkar.
2. Chrome'da `chrome://extensions` adresini aç.
3. Sağ üstten **Geliştirici modu**nu aç.
4. **Paketlenmemiş öğe yükle**'ye tıkla ve `manifest.json` dosyasının bulunduğu klasörü seç.
5. Açılan karşılama sayfasında onay ver, ardından İngilizce altyazılı bir video aç.

## Kısayollar

| Yer | Tuş | İşlev |
|---|---|---|
| Video | `Z` | Son kaydedilen kelimeyi geri al |
| Video | `D` | Çift altyazıyı aç veya kapat |
| Kartlar | `Boşluk` | Kartı çevir |
| Kartlar | `→` / `←` | Bildim / Bilemedim |
| Kartlar | `Esc` | Listeye dön |

## Gizlilik

Hesap, reklam ve kullanım takibi yok. Kelimelerin ve notların kendi bilgisayarında saklanır. Altyazı cümleleri ve kelimeler, yalnızca sen onay verdikten sonra Google Çeviri'ye, kelimeler ayrıca [dictionaryapi.dev](https://dictionaryapi.dev/) sözlüğüne gönderilir. Ayrıntılar: [gizlilik politikası](docs/gizlilik.html).

## Nasıl çalışıyor?

Manifest V3 ve sade JavaScript ile yazıldı, derleme adımı veya bağımlılık yok.

| Dosya | Görevi |
|---|---|
| `content.js` | Altyazıyı okur, tıklamaları yakalar, kelimeleri renklendirir |
| `background.js` | Çeviri ve sözlük isteklerini yapar |
| `dashboard.*` | Kelime listesi, kartlar, ayarlar ve dışa aktarma |
| `popup.*` | Araç çubuğu penceresi |
| `common.js` | Ortak ayarlar ve yardımcı işlevler |

## Bilinen sınırlar

- Çeviri, Google Çeviri'nin belgelenmemiş ücretsiz adresini kullanır. Google bunu sınırlarsa çeviri durabilir.
- YouTube veya Netflix altyazı yapısını değiştirirse eklentinin güncellenmesi gerekir.

Bu proje yapay zekâ desteğiyle geliştirildi. YouTube, Netflix, Google veya Anki ile bağlantısı yoktur.

---

## English

Cımbız ("tweezers" in Turkish) is a Chrome extension for learning English vocabulary from YouTube and Netflix subtitles. Click a word to see its translation and save it with the sentence it appeared in, then review it with spaced repetition cards.

- Dual subtitles, with saved words highlighted in the captions
- Reviews after 1, 3, 7 and 14 days (Leitner system)
- Pronunciation, synonyms, antonyms, examples and personal notes
- Export to Anki (CSV), PDF or TXT
- Eight translation languages. The interface is in Turkish.

**Install:** download the ZIP, extract it, open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select the folder that contains `manifest.json`.

**Privacy:** no accounts, ads or tracking. Words and notes stay on your computer. After you give consent, subtitle text is sent to Google Translate and individual words to dictionaryapi.dev.

Built with AI assistance. Not affiliated with YouTube, Netflix, Google or Anki.
