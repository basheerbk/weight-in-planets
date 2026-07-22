/*
  Guided HX711 calibration — ESP8266

  Serial Monitor: 115200, "Both NL & CR" or "Newline"

  Steps (follow on-screen prompts):
    1. Clear the scale, press Enter
    2. Place known weight, type grams (e.g. 900), Enter
    3. Copy the printed CALIBRATION_FACTOR into weight_in_planet.ino

  Library: HX711 by bogde
  Pins: DT→D2, SCK→D1, VCC→3V3, GND→GND
*/

#include <ESP8266WiFi.h>
#include <HX711.h>

const int LOADCELL_DOUT_PIN = D2;  // GPIO4 — must match weight_in_planet.ino
const int LOADCELL_SCK_PIN  = D1;  // GPIO5

HX711 scale;

enum Step {
  WAIT_EMPTY,
  WAIT_WEIGHT_VALUE,
  DONE
};

Step step = WAIT_EMPTY;
String lineBuf;

void flushSerial() {
  while (Serial.available()) {
    Serial.read();
  }
}

bool readLine(String& out) {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\r') {
      continue;
    }
    if (c == '\n') {
      out = lineBuf;
      lineBuf = "";
      return true;
    }
    lineBuf += c;
  }
  return false;
}

void setup() {
  WiFi.mode(WIFI_OFF);
  WiFi.forceSleepBegin();
  delay(1);

  Serial.begin(115200);
  delay(300);
  Serial.println();
  Serial.println(F("=== HX711 guided calibration ==="));
  Serial.println(F("Set Serial Monitor line ending to Newline."));
  Serial.println();

  scale.begin(LOADCELL_DOUT_PIN, LOADCELL_SCK_PIN);
  if (!scale.is_ready()) {
    Serial.println(F("ERROR: HX711 not found. Check wiring."));
  }

  scale.set_scale();  // raw units (divide by 1)
  Serial.println(F("1) Remove ALL weight from the scale."));
  Serial.println(F("   Then press Enter."));
  flushSerial();
}

void loop() {
  String line;
  if (!readLine(line)) {
    return;
  }

  if (step == WAIT_EMPTY) {
    Serial.println(F("Taring (keep scale empty)..."));
    delay(500);
    scale.tare(20);
    float zeroCheck = scale.get_units(20);
    Serial.print(F("Zero check (should be near 0): "));
    Serial.println(zeroCheck, 1);
    Serial.println();
    Serial.println(F("2) Place your KNOWN weight on the scale."));
    Serial.println(F("   Type the weight in grams and press Enter."));
    Serial.println(F("   Example: 900"));
    step = WAIT_WEIGHT_VALUE;
    return;
  }

  if (step == WAIT_WEIGHT_VALUE) {
    float knownGrams = line.toFloat();
    if (knownGrams <= 0.0f) {
      Serial.println(F("Invalid number. Type grams again, e.g. 900"));
      return;
    }

    Serial.print(F("Known weight: "));
    Serial.print(knownGrams, 1);
    Serial.println(F(" g"));
    Serial.println(F("Reading scale (hold still)..."));
    delay(800);

    // With set_scale() default, get_units == raw after tare
    float reading = scale.get_units(30);
    Serial.print(F("Raw reading: "));
    Serial.println(reading, 2);

    if (fabs(reading) < 100.0f) {
      Serial.println(F("Reading too small — is the weight on the scale?"));
      Serial.println(F("Type grams again when ready."));
      return;
    }

    float factor = reading / knownGrams;
    Serial.println();
    Serial.println(F("=== SUCCESS ==="));
    Serial.print(F("CALIBRATION_FACTOR = "));
    Serial.println(factor, 3);
    Serial.println();
    Serial.println(F("Copy that number into weight_in_planet.ino:"));
    Serial.print(F("#define CALIBRATION_FACTOR "));
    Serial.print(factor, 3);
    Serial.println(F("f"));
    Serial.println();
    Serial.println(F("Quick check with this factor:"));
    scale.set_scale(factor);
    float check = scale.get_units(20);
    Serial.print(F("Measured: "));
    Serial.print(check, 1);
    Serial.println(F(" g  (should be close to your known weight)"));
    Serial.println();
    Serial.println(F("Press Enter to recalibrate from scratch."));
    step = DONE;
    return;
  }

  if (step == DONE) {
    scale.set_scale();
    step = WAIT_EMPTY;
    Serial.println();
    Serial.println(F("1) Remove ALL weight from the scale."));
    Serial.println(F("   Then press Enter."));
  }
}
