# Weight in Planet

ESP8266 + HX711 + **4× load cells** → USB serial. No Wi‑Fi.

Shows Earth weight and equivalent weight on other planets.

## Hardware

- 4× ~40 kg half-bridge load cells → **~160 kg** total (OK for body weight)
- 1× HX711
- ESP8266 (NodeMCU)

## ESP8266 ↔ HX711

| HX711 | ESP8266 |
|-------|---------|
| VCC   | 3V3     |
| GND   | GND     |
| DT    | D2      |
| SCK   | D1      |

## 4 load cells → one HX711 (critical)

Bathroom-scale cells usually have **3 wires**. Wrong wiring is why 900 g looked like full-scale and body weight showed ~80 g.

### 1) Find the middle (signal) wire on each cell

With a multimeter, measure resistance between each pair of wires:

- The pair with **~2×** the resistance = the two **outer** wires
- The remaining wire = **middle / center tap** (signal)

Example: white–black = 2 kΩ, red–white = 1 kΩ, red–black = 1 kΩ → **red** is middle.

### 2) Wire the four cells in a bridge (no combinator board)

Place cells at four corners of a platform (like a bathroom scale).

1. Connect all matching **outer** wires in a **ring/loop**  
   (all “color A” outers together in a loop with all “color B” outers — see [Circuit Journal diagram](https://circuitjournal.com/50kg-load-cells-with-HX711)).
2. From one diagonal: the two **middle** wires → **E+** and **E-** on HX711.
3. From the other diagonal: the two **middle** wires → **A+** and **A-** on HX711.

Easier option: a **SparkFun Load Cell Combinator** (or similar) — one cell per corner socket, then RED/BLK/WHT/GRN to HX711.

### 3) Check wiring before calibrating

Upload `firmware/calibrate/calibrate.ino`, tare empty, put **900 g** on:

| Raw `get_units` after tare | Meaning |
|----------------------------|---------|
| Small (thousands–hundreds of thousands) | Wiring likely OK |
| Near ±8 000 000 | Wrong / incomplete bridge — fix wiring |

With a correct 160 kg setup, 900 g must **not** nearly fill the ADC.

## Arduino IDE

1. ESP8266 board support  
2. Library **HX711** by bogde  
3. Board: NodeMCU 1.0 (or yours)  
4. Serial: **115200**, line ending **Newline**

## Calibrate

1. Upload `firmware/calibrate/calibrate.ino`
2. Empty scale → Enter (tare)
3. Known weight on → type grams (prefer **10 000–20 000** for body-scale accuracy, or 900 if that’s what you have)
4. Copy printed `CALIBRATION_FACTOR` into `weight_in_planet.ino`
5. Upload main sketch

Prefer calibrating with something heavier than 900 g when possible (e.g. a 10–20 kg dumbbell).

## Serial commands (main sketch)

| Key | Action |
|-----|--------|
| `t` | Tare |
| `s` | Flip sign (fixes negative weight) |
| `+` / `-` | Fine-tune factor ±1% |
| `f` | Print factor |
| `u` | Toggle g / kg |
| `?` | Help |

## Live planet UI (Vercel)

The UI is a static site. Your **browser** talks to the ESP8266 over USB (Web Serial) — Vercel only hosts the page.

**Requirements:** Chrome or Edge on desktop · ESP8266 plugged in · Serial Monitor closed

### Deploy

```bash
cd web
vercel
```

For production:

```bash
cd web
vercel --prod
```

Or import the `web` folder in the [Vercel dashboard](https://vercel.com/new) (Root Directory: `web`, Framework: Other).

### Use the hosted site

1. Open your `*.vercel.app` URL in **Chrome/Edge**
2. Click **Connect scale** → pick the ESP8266 COM port
3. **Tare** → step on

### Local UI (optional)

```bash
cd web
npx --yes serve .
```

Or the older Flask bridge: `cd pc && python server.py`

## Body weight tips

1. Rigid platform on all 4 corners; stand in the center  
2. Tare with **platform only** (send `t`)  
3. Then step on — expect ~76 kg, not grams  
4. If still ~0.08 kg with you on it → bridge wiring still wrong  
