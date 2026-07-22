/*
  Weight in Planet - ESP8266 + HX711 (serial only, no WiFi)

  Pins (NodeMCU):
    HX711 DT  -> D2 (GPIO4)
    HX711 SCK -> D1 (GPIO5)
    HX711 VCC -> 3V3
    HX711 GND -> GND

  Serial 115200
  Single-letter: t tare, s flip, +/-, f factor, u units, ? help

  Web / line protocol (send with newline):
    CAL0          tare empty for calibrate -> CAL_READY or CAL_ERR,...
    CAL,<grams>   set known weight       -> CAL_OK,factor,measured,known
    TARE          tare
*/

#include <ESP8266WiFi.h>
#include <EEPROM.h>
#include <HX711.h>
#include <math.h>

const int LOADCELL_DOUT_PIN = 04;
const int LOADCELL_SCK_PIN  = 05;

const int EEPROM_MAGIC_ADDR = 0;
const int EEPROM_FACTOR_ADDR = 4;
const uint32_t FACTOR_MAGIC = 0x57315031UL;

float calibrationFactor = 10.856f;
HX711 scale;
bool showKg = true;
bool suppressWeight = false;
String lineBuf;

struct Planet {
  const char* name;
  float g_earth;
};

const Planet PLANETS[] = {
  {"Mercury", 0.378f},
  {"Venus",   0.907f},
  {"Moon",    0.166f},
  {"Mars",    0.377f},
  {"Jupiter", 2.530f},
  {"Saturn",  1.065f},
  {"Uranus",  0.886f},
  {"Neptune", 1.140f},
  {"Pluto",   0.063f},
};
const int PLANET_COUNT = sizeof(PLANETS) / sizeof(PLANETS[0]);
const float NOISE_FLOOR_G = 5.0f;

void applyScale() {
  scale.set_scale(calibrationFactor);
}

void saveFactor() {
  EEPROM.put(EEPROM_MAGIC_ADDR, FACTOR_MAGIC);
  EEPROM.put(EEPROM_FACTOR_ADDR, calibrationFactor);
  EEPROM.commit();
}

bool loadFactor() {
  uint32_t magic = 0;
  EEPROM.get(EEPROM_MAGIC_ADDR, magic);
  if (magic != FACTOR_MAGIC) return false;
  float stored = 0;
  EEPROM.get(EEPROM_FACTOR_ADDR, stored);
  if (fabsf(stored) < 0.0001f || isnan(stored) || isinf(stored)) return false;
  calibrationFactor = stored;
  return true;
}

void printHelp() {
  Serial.println(F("t=tare  CAL0 / CAL,<g>  s=flip  +/-=tune  f=factor  ?=help"));
}

void printOne(const char* name, float grams) {
  Serial.print(name);
  Serial.print(F(": "));
  if (showKg) {
    Serial.print(grams / 1000.0f, 2);
    Serial.println(F(" kg"));
  } else {
    Serial.print(grams, 1);
    Serial.println(F(" g"));
  }
}

void printReading(float grams) {
  if (fabsf(grams) < NOISE_FLOOR_G) {
    Serial.println(F("Empty - place object (or tare with t)"));
    return;
  }
  if (grams < 0.0f) {
    Serial.println(F("(negative - send s to flip sign)"));
  }

  Serial.println();
  printOne("Earth", grams);
  for (int i = 0; i < PLANET_COUNT; i++) {
    printOne(PLANETS[i].name, grams * PLANETS[i].g_earth);
  }

  Serial.print(F("WEIGHT_G,"));
  Serial.print(grams, 2);
  for (int i = 0; i < PLANET_COUNT; i++) {
    Serial.print(',');
    Serial.print(PLANETS[i].name);
    Serial.print(',');
    Serial.print(grams * PLANETS[i].g_earth, 2);
  }
  Serial.println();
}

void doCalZero() {
  suppressWeight = true;
  scale.set_scale();
  delay(300);
  scale.tare(30);
  delay(200);
  float zero = scale.get_units(25);
  if (fabsf(zero) > 80.0f) {
    Serial.print(F("CAL_ERR,zero_unstable,"));
    Serial.println(zero, 2);
    applyScale();
    suppressWeight = false;
    return;
  }
  Serial.println(F("CAL_READY"));
}

void doCalKnown(float knownGrams) {
  if (knownGrams <= 0.0f) {
    Serial.println(F("CAL_ERR,invalid_grams"));
    applyScale();
    suppressWeight = false;
    return;
  }

  delay(500);
  float sum = 0;
  for (int i = 0; i < 5; i++) {
    sum += scale.get_units(20);
    delay(80);
  }
  float reading = sum / 5.0f;

  // Reject near-empty readings (common cause of huge wrong weights later)
  if (fabsf(reading) < 500.0f) {
    Serial.println(F("CAL_ERR,too_small"));
    applyScale();
    suppressWeight = false;
    return;
  }

  // Raw sensitivity should be in a sensible range for a known mass
  float sens = fabsf(reading) / knownGrams;
  if (sens < 0.05f || sens > 5000.0f) {
    Serial.print(F("CAL_ERR,bad_range,"));
    Serial.println(sens, 4);
    applyScale();
    suppressWeight = false;
    return;
  }

  calibrationFactor = reading / knownGrams;
  applyScale();
  delay(200);
  float check = scale.get_units(30);
  float err = fabsf(check - knownGrams) / knownGrams;
  if (err > 0.08f) {
    Serial.print(F("CAL_ERR,check_fail,"));
    Serial.print(check, 2);
    Serial.print(',');
    Serial.println(knownGrams, 2);
    // still keep factor but warn client
  }

  saveFactor();

  Serial.print(F("CAL_OK,"));
  Serial.print(calibrationFactor, 4);
  Serial.print(',');
  Serial.print(check, 2);
  Serial.print(',');
  Serial.println(knownGrams, 2);

  suppressWeight = false;
}

// Correct factor using true weight while load is on the scale:
// FIX,<true_grams>  e.g. FIX,75000 for 75 kg
void doFix(float trueGrams) {
  if (trueGrams <= 0.0f) {
    Serial.println(F("CAL_ERR,invalid_grams"));
    return;
  }

  suppressWeight = true;
  applyScale();
  delay(300);

  float sum = 0;
  for (int i = 0; i < 5; i++) {
    sum += scale.get_units(20);
    delay(80);
  }
  float shown = sum / 5.0f;

  if (fabsf(shown) < 50.0f) {
    Serial.println(F("CAL_ERR,too_small"));
    suppressWeight = false;
    return;
  }

  // shown = raw/factor ; want true = raw/newFactor
  // newFactor = factor * (shown / true)
  calibrationFactor = calibrationFactor * (shown / trueGrams);
  applyScale();
  delay(200);
  float check = scale.get_units(30);
  saveFactor();

  Serial.print(F("FIX_OK,"));
  Serial.print(calibrationFactor, 4);
  Serial.print(',');
  Serial.print(check, 2);
  Serial.print(',');
  Serial.print(trueGrams, 2);
  Serial.print(',');
  Serial.println(shown, 2);

  suppressWeight = false;
}


void handleLineCommand(String line) {
  line.trim();
  if (line.length() == 0) return;

  if (line.equalsIgnoreCase("CAL0") || line.equalsIgnoreCase("CAL_ZERO")) {
    doCalZero();
    return;
  }

  if (line.startsWith("CAL,") || line.startsWith("cal,")) {
    float known = line.substring(4).toFloat();
    doCalKnown(known);
    return;
  }

  if (line.startsWith("FIX,") || line.startsWith("fix,")) {
    float truth = line.substring(4).toFloat();
    doFix(truth);
    return;
  }

  if (line.equalsIgnoreCase("TARE") || line.equalsIgnoreCase("t")) {
    scale.tare(25);
    Serial.println(F("TARE_OK"));
    return;
  }

  if (line.equalsIgnoreCase("f") || line.equalsIgnoreCase("FACTOR")) {
    Serial.print(F("FACTOR,"));
    Serial.println(calibrationFactor, 4);
    return;
  }

  // Single-char commands sent as a one-char line from some clients
  if (line.length() == 1) {
    char c = line.charAt(0);
    if (c == 't' || c == 'T') {
      scale.tare(25);
      Serial.println(F("TARE_OK"));
    } else if (c == 's' || c == 'S') {
      calibrationFactor = -calibrationFactor;
      applyScale();
      saveFactor();
      Serial.print(F("FACTOR,"));
      Serial.println(calibrationFactor, 4);
    } else if (c == '+') {
      calibrationFactor *= 1.01f;
      applyScale();
      Serial.print(F("FACTOR,"));
      Serial.println(calibrationFactor, 4);
    } else if (c == '-') {
      calibrationFactor *= 0.99f;
      applyScale();
      Serial.print(F("FACTOR,"));
      Serial.println(calibrationFactor, 4);
    } else if (c == 'u' || c == 'U') {
      showKg = !showKg;
    } else if (c == '?' || c == 'h' || c == 'H') {
      printHelp();
    }
  }
}

void pollSerial() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      String line = lineBuf;
      lineBuf = "";
      handleLineCommand(line);
      continue;
    }
    // '+' and '-' are single-shot fine-tune keys — always safe to run
    // immediately since no multi-char command starts with them.
    if (lineBuf.length() == 0 && (c == '+' || c == '-')) {
      String one;
      one += c;
      handleLineCommand(one);
      continue;
    }
    lineBuf += c;
    if (lineBuf.length() > 48) {
      lineBuf = "";
    }
  }
}

void setup() {
  WiFi.mode(WIFI_OFF);
  WiFi.forceSleepBegin();
  delay(1);

  EEPROM.begin(32);
  Serial.begin(115200);
  delay(200);
  Serial.println();
  Serial.println(F("Weight in Planet - ESP8266 + HX711"));
  Serial.println(F("Pins: DT=D2  SCK=D1"));
  printHelp();

  scale.begin(LOADCELL_DOUT_PIN, LOADCELL_SCK_PIN);
  if (!scale.is_ready()) {
    Serial.println(F("HX711 not found. Check wiring (DT->D2, SCK->D1)."));
  }

  if (loadFactor()) {
    Serial.print(F("Loaded EEPROM factor: "));
  } else {
    Serial.print(F("Using default factor: "));
  }
  Serial.println(calibrationFactor, 4);
  Serial.print(F("FACTOR,"));
  Serial.println(calibrationFactor, 4);

  applyScale();
  scale.tare(25);
  Serial.println(F("TARE_OK"));
}

void loop() {
  pollSerial();

  if (!suppressWeight && scale.is_ready()) {
    printReading(scale.get_units(15));
  } else if (!scale.is_ready()) {
    Serial.println(F("HX711 not ready"));
  }

  delay(700);
}
