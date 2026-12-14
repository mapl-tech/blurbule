# Demo photos

`npm run seed` copies these into `storage/` as if each person had uploaded them. Nobody in them exists.

- **`<person>-bare.jpg`** is the person's face profile photo: an AI-generated portrait, front-on, with no makeup. For an artist, a copy of it is also each look's before photo, until the Kling pairs replace them.
- **`<person>-<look>.jpg`** is that same photo with the look's makeup rendered onto it. The face, the light and the framing are identical, so before and after line up exactly and the only difference is the makeup.

The site footer tells visitors both things.

## How the faces were made

Each face was generated with the Z-Image-Turbo model on [AI Horde](https://aihorde.net), a free, crowdsourced service, at 768 × 960 (9 steps, CFG 1, k_euler sampler). The prompt was:

> Close-up beauty portrait photograph of *{description}*, completely bare face with no makeup at all, natural skin texture with visible pores, natural unfilled brows, natural lips, facing the camera straight on, head and shoulders centered in frame, neutral relaxed expression with mouth closed, soft even window daylight, shot on a full-frame camera with an 85mm lens at f/4, sharp focus, realistic photo

| Person | Description | Seed |
| --- | --- | --- |
| Amara | a 36-year-old Nigerian woman with very deep dark brown skin with warm undertones, oval face, almond-shaped eyes with hooded eyelids, broad nose, full lips, softly arched brows, black hair braided back into a low bun, wearing a plain cream knit sweater, plain pale pink wall behind her | 401 |
| Mei Lin | a 29-year-old Chinese Singaporean woman with fair light skin with neutral undertones, round face, upturned almond-shaped monolid eyes with no eyelid crease, straight brows, medium lips, straight black shoulder-length hair tucked behind her ears, wearing a plain white t-shirt, plain warm off-white wall behind her | test run |
| Priya | a 33-year-old South Indian British woman with medium brown skin with olive undertones, oval face, deep-set almond eyes, high-arched brows, full lips with a fuller bottom lip, long dark brown hair pulled back, wearing a plain black top, plain pale pink wall behind her | 401 |
| Sofia | a 28-year-old Mexican woman with light tan skin with warm golden undertones, heart-shaped face, large round wide-set eyes with a visible eyelid crease, narrow nose, medium lips with a fuller top lip, softly arched brows, wavy dark brown hair in a low ponytail, wearing a plain sage green t-shirt, plain warm off-white wall behind her | 401 |
| Nia | a 31-year-old African American woman with brown skin with warm undertones, round face, almond eyes with hooded eyelids and slightly downturned outer corners, broad nose, full lips, softly arched brows, natural black hair in a puff on top of her head, wearing a plain grey sweatshirt, plain pale pink wall behind her | 401 |
| Hana | a 27-year-old Japanese woman with very fair skin with cool undertones and an even skin tone with no flush or redness on the cheeks, oblong face, narrow monolid eyes with no eyelid crease, narrow nose, thin lips, straight brows, straight black hair with a blunt fringe, wearing a plain navy t-shirt, plain warm off-white wall behind her | 402 |
| Zainab | a 36-year-old Nigerian woman with the deepest dark skin with neutral undertones, square jaw, upturned almond eyes with a visible eyelid crease, broad nose, full lips with a fuller bottom lip, high-arched brows, short black natural hair cropped close, wearing a plain white t-shirt, plain warm off-white wall behind her | 402 |
| Grace | a 58-year-old Ghanaian British woman with deep brown skin with neutral undertones, natural fine lines around her eyes and mouth, diamond-shaped face with high cheekbones, round wide-set eyes with hooded eyelids, full lips, softly arched brows, her hair wrapped in a smooth plain muted mauve silk head wrap, a few grey hairs at her temples, wearing a plain charcoal crew-neck sweater, plain pale pink wall behind her | 405 |
| Ada (learner) | a 26-year-old Nigerian American woman with brown skin with warm undertones, oval face, almond eyes with hooded eyelids, broad nose, full lips, softly arched brows, black box braids pulled back, wearing a plain white t-shirt, plain light beige wall behind her | 401 |

The model gave Hana's fair skin flushed cheeks despite the prompt, so most of that redness was taken out of her photo (lightness and texture untouched) to keep the bare photo free of anything that reads as blush.

Grace wears a head wrap because every version with short grey hair came out with a visible grid pattern in the hair.

## How the makeup was rendered

A script found 478 face landmarks in each bare photo with Google's MediaPipe Face Landmarker, then painted each step of the look in CIELAB colour space, so the skin's own light, shadow and texture show through the colour the way they do through real makeup: an even base, concealer under the eyes, eyeshadow (transition shade, lid shade, cut crease or shimmer where the look has them), liner, mascara, filled brows, blush, highlight and lips. The colours are the look's product shades, which are also the swatches shown beside each product.

Every photo was then cropped to 4:5 at 640 × 800, with the face at the same width and the eyes on the same line.

## Replacing them

Keep the file names, delete `data/makemeup.db` and run `npm run seed` again (README.md, "Run it"). Real photos need the person's consent to be shown, and their face profile and looks should match the person in them.
