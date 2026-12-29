# realisticgamedesign

**Claude için bir skill: 3D oyunlar low poly deneme gibi değil, yapan kişinin istediği stilde görünsün ve oyun gibi hissettirsin.**

[English](README.md)

Yapay zekâya "bana gerçekçi bir oyun yap" dediğinde kutular, kapsüller ve düz renkler alırsın; çünkü bu cümle hangi tekniğin, hangi sırayla, hangi değerle kullanılacağını söylemez. Bu skill
**önce sana sorar**: hangi stil, hangi ışık, texture ve normal map ne kadar belirgin, karakterler nasıl, oyun nasıl hissettirsin, hangi cihazda çalışsın. Cevapların ayara dönüşür ve oyun bu ayarlarla, daha önce
çalıştırılmış kodla kurulur. Sonra ekrana bakar ve düzeltir.

![Yedi stilde aynı köy: gerçekçi, sinematik, el boyaması, toon, karanlık, neon ve retro](docs/images/styles.jpg)

*Tek sahne, yedi stil. Değişen yalnızca `createStage({ style })`. Panel (F4) bütün ayarları kaydırıcı olarak gösterir ve oyununa yapıştıracağın satırı kopyalar.*

![Aynı köyün önceki ve sonraki hâli](docs/images/village-before-after.jpg)

*Solda yapay zekânın genelde kurduğu sahne. Sağda aynı yerlerdeki aynı nesneler, kit ile yükseltilmiş hâli. Kapsül, oyunun kapsülü götürdüğü yere yürüyen bir insana dönüştü.*

![Aynı platform oyununun önceki ve sonraki hâli](docs/images/platformer-before-after.jpg)

*Bütün oyun tek çağrıyla: `adopt(stage, scene, { people })`. Oyun kodu olduğu gibi kalıyor.*

## İçinde ne var

- **Koddan önce sorular:** hazır cevaplı kısa bir tur, ardından satır satır değiştirebildiğin bir ayar kartı
- **Yedi stil**, her teknik için değerleriyle: gerçekçi, sinematik, el boyaması, toon, karanlık, neon, retro. Karıştırabilir, tek tek ayarları oyun çalışırken oynatabilirsin
- **24 grafik tekniği**, başlangıç değerleri ve sık yapılan hatalarla; three.js, Unity, Unreal ve Godot için
- **three.js kiti** (WebGPU, yoksa WebGL 2): gökyüzü ve ışık, erozyonlu arazi, çim, büyüyen ağaçlar, su, yağmur, god rays, fenerli ve lambalı iç mekânlar, fizik, kumaş, kuşlar, doku dosyası istemeyen 20 PBR malzeme
- **İnsanlar:** iskeletli, giyimli bir insan modeli; yüzü, saç kartları, rengi değişen ve çıkarılabilen kıyafetleri var. Yürüme, koşma, zıplama, bakma ve göz kırpma koddan geliyor. Deri, göz, saç ve kumaş shader'ları Mixamo gibi hazır modelleri de iyileştiriyor
- **3D artist araçları:** quad mesh, UV açma, normal / AO / curvature bake, LOD ve GLB; hem Blender betiği olarak hem tarayıcıda. Edge flow'dan texel density'ye bütün terimlerin rehberi
- **Basit oyunları kurtarma:** kutulara pah ve malzeme gelir, yeşil koniler ağaca, kapsüller insana dönüşür
- **Oyun hissi:** hit stop, sarsıntı, geri tepme, toz, ayak izi, coyote time, dosyasız sesler
- **Performans:** tek geometri geçişi, çözünürlük yükseltme, kare hızını tutan otomatik ayar ve neyin yavaş olduğunu bulma rehberi

| | |
|---|---|
| ![Kasketli, atkılı ve sırt çantalı gezgin](docs/images/traveller.jpg) | ![Aynı modelden yedi farklı insan](docs/images/crowd.jpg) |
| Gezgin: quad, UV ve bake bu skill'in Blender betiğiyle yapıldı | Tek model, çok insan: ten, saç, renk, kıyafet, boy |
| ![Alacakaranlıkta bir vadi, yanan bir taş fener ve el sallayan bir adam](docs/images/five-lanterns.jpg) | ![Nehir boyunca dağlara doğru yürüyen bir gezgin, arkadan](docs/images/starter.jpg) |
| *Beş Fener*, kitle yapılmış küçük bir oyun | Her yeni tarayıcı oyununun üzerine kurulduğu başlangıç sahnesi |

![Karanlık bir metro peronu, titreyen lambanın altında hareketsiz duran bir adam](docs/images/interior.jpg)

*Son Durak, ikinci başlangıç sahnesi: gökyüzü ve güneş olmayan mekânlar. Bir el feneri, zor yanan lambalar ve peronda biri.*

![Sculpt, quad, UV, normal map ve bitmiş hâliyle bir yangın musluğu](docs/images/model-viewer.jpg)

*Sculpt, quad, UV, bake ve malzeme; hepsi tarayıcıda yapıldı. Model görüntüleyici her adımı gösterir, kendi dosyaların için de aynısını yapar.*

## Kurulum

**Claude Code**

```
claude plugin marketplace add 02fatihaslan-pixel/realisticgamedesign-claude-skill
claude plugin install realisticgamedesign@realisticgamedesign
```

Elle: `skills/realisticgamedesign` klasörünü `~/.claude/skills/` içine (bütün projeler) ya da projendeki `.claude/skills/` içine kopyala.

**Claude uygulaması:** `dist/realisticgamedesign.skill` dosyasını indir, Plugins sayfasında Add > Upload plugin ile yükle.

## Kullanım

Ne istediğini yazman yeterli, skill kendiliğinden devreye girer.

- "Terk edilmiş bir metro istasyonunda geçen, tarayıcıda açılan bir korku oyunu yap."
- "Göl kenarında, el boyaması gibi duran sakin bir balık tutma oyunu."
- "Three.js oyunum çalışıyor ama her şey kutu gibi. Grafikleri düzelt, oynanışa dokunma."
- "Kahraman bir kapsül. Gerçek bir karakter ver."
- "Bu modelin UV'sini aç, high poly'den bake al ve UV'leri göster."
- "Oyun dizüstümde kasıyor."
- "Güzel görünüyor ama oyun hissi yok."

## Örnekleri dene

Modüller bir web sunucusu ister, dosyaya çift tıklamak yetmez:

```
npx serve .
```

| Örnek | Adres |
|---|---|
| Önce ve sonra: köy ve platform oyunu | `/examples/before-after/` |
| Model görüntüleyici: wireframe, UV, bake haritaları; kendi GLB dosyanı sürükleyip bırakabilirsin | `/examples/model-viewer/` |
| Beş Fener, birinci şahıs küçük oyun | `/examples/five-lanterns/` |
| Tek köy, yedi stil; bütün ayarlar kaydırıcı olarak | `/examples/styles/` |
| Açık hava oyunları için başlangıç sahnesi | `/skills/realisticgamedesign/assets/threejs/` |
| Son Durak, iç mekân başlangıç sahnesi: karanlıkta kısa bir yürüyüş | `/skills/realisticgamedesign/assets/threejs/interior/` |

Kaliteyi seçmek için adrese `?quality=low`, `medium`, `high` ya da `ultra` ekle; kare hızı ve ekran kartı adı için `F3`'e bas. GitHub Pages açılırsa deponun ana sayfası hepsini listeler.

**İki ekran kartı olan dizüstünde yavaş mı?** Tarayıcılar çoğu zaman zayıf olanı kullanır. Windows'ta: Ayarlar, Sistem, Ekran, Grafikler, tarayıcıyı ekle, Yüksek performans, tarayıcıyı yeniden başlat.

## Teknikler

Ridged multifractal, procedural grass, signed distance fields, space colonization, texture / normal / roughness mapping, Mie scattering, cascaded ve soft shadows, ambient occlusion, god rays, volumetric light, emissive
lights, procedural animation, verlet integration, boids, rigid body physics, flow maps, rain particles, screen space reflections, motion blur, bloom, ACES tone mapping. Ek olarak: gökyüzünden gelen ortam ışığı, su erozyonu, temporal
upscaling, deri altı saçılma, saç kartları, ıslaklık.

## Bilmen iyi olur

- three.js `0.187.0` sürümüne sabit. Sonraki sürümler kitin kullandığı bazı geçişleri kaldırdı.
- Kit, ekran kartı olmayan bir makinede, WebGPU ve WebGL 2 ile Chromium'da denendi: görüntü ve shader'lar kontrol edildi, gerçek kartlardaki kare hızı ölçülmedi. Ölçersen issue aç.
- Unity, Unreal ve Godot rehberleri bu motorların belgelerinden (Aralık 2026) ve aynı algoritmalardan yazıldı; örnek projeleri henüz yok.
- 2D ve piksel sanat için değil.

## Klasörler

```
skills/realisticgamedesign/   skill: SKILL.md, references/, assets/threejs/, scripts/
examples/                     kiti kullanan dört örnek
dist/                         Claude uygulaması için tek dosya
.claude-plugin/               depoyu Claude Code'da kurulabilir yapar
```

## Lisans

Kod ve modeller [MIT](LICENSE). Kit [three.js](https://threejs.org) (MIT) ve fizik kullanırsan [Rapier](https://rapier.rs) (Apache 2.0) kütüphanelerini jsDelivr üzerinden yükler. Katkıya açık: yeni bir
malzeme tarifi, ikinci bir karakter, başka bir motor için örnek proje.
