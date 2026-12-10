// =====================================================================
// FedXCollision - Arduino Uno obstacle-warning box (two-way serial)
// FedXCollision: An Explainable Federated Learning Framework for
// Industrial Collision Classification in Industry 4.0
//
// Based on Naik's working sketch (hardware/arduino/original_sketch/
// sketch_fedx007.ino). Pins, LCD (0x27, 16x2), 9600 baud, distance
// thresholds and buzzer frequencies are unchanged. No servo.
//
// WHAT CHANGED (and why)
//  1. Non-blocking loop: delay(300) replaced by millis() timing, so
//     serial commands are read continuously. A measurement still takes
//     up to 30 ms (pulseIn timeout, same as before).
//  2. WARNING buzzer is now INTERMITTENT (1000 Hz, 250 ms on / 250 ms
//     off, millis-based). The original sketch played a continuous
//     1000 Hz tone. DANGER stays CONTINUOUS at 2000 Hz.
//  3. Structured telemetry, one line per measurement (every 200 ms):
//       DATA,<seq>,<dist_cm|NA>,<sensor>,<output>,<host>,<GYRB>,<buzzer>
//     plus BOOT / ACK / ERR / INFO lines (see docs/HARDWARE_INTEGRATION.md).
//  4. Receives commands from the Python backend (newline-terminated):
//       SAFE | WARNING | DANGER | AUTO | PING | STATUS
//     The box shows the WORSE of its own sensor level and the backend
//     level, so a backend "SAFE" can never hide a real obstacle.
//  5. Fail-safe: if no valid command arrives for 3 s (backend stopped,
//     cable pulled, Serial Monitor closed), the backend level is dropped
//     and the box runs on its own sensor exactly like the original sketch.
//  6. Invalid commands are ignored and reported as ERR,BAD_CMD.
//  7. LCD is rewritten only when its text changes (no flicker).
//
// SENSOR TIMEOUT (no echo within 30 ms):
//  - no backend level active: green/yellow/red OFF, buzzer silent,
//    LCD "SENSOR TIMEOUT / CHECK SENSOR", ERR,SENSOR_TIMEOUT sent.
//    (Same as the original sketch.)
//  - backend level active (e.g. DANGER from the dashboard): that level
//    is still shown so a sensor fault cannot silence a backend warning;
//    LCD line 2 reads "SENSOR TIMEOUT".
//
// LCD column 16 of line 1 shows '*' while the backend link is active.
// Blue LED stays ON while the system is powered and running.
//
// Library: "LiquidCrystal I2C" (Frank de Brabander) via Library Manager.
// Close the Serial Monitor before starting the FedXCollision backend:
// only one program can open the COM port.
// =====================================================================

#include <Wire.h>
#include <LiquidCrystal_I2C.h>

LiquidCrystal_I2C lcd(0x27, 16, 2);

#define TRIG 9
#define ECHO 10

#define GREEN 2
#define YELLOW 3
#define RED 4
#define BLUE 5

#define BUZZER 8

// ---- thresholds and timing (unchanged thresholds) ----
const float SAFE_ABOVE_CM   = 30.0;   // distance > 30 cm      -> SAFE
const float DANGER_BELOW_CM = 15.0;   // distance < 15 cm      -> DANGER, 15-30 -> WARNING
const unsigned long ECHO_TIMEOUT_US     = 30000UL;
const unsigned long MEASURE_INTERVAL_MS = 200;
const unsigned long HOST_TIMEOUT_MS     = 3000;
const unsigned long WARN_BEEP_ON_MS     = 250;
const unsigned long WARN_BEEP_OFF_MS    = 250;
const unsigned int  WARN_TONE_HZ   = 1000;
const unsigned int  DANGER_TONE_HZ = 2000;

#define PROTOCOL_VERSION 1

// ---- levels ----
const int8_t LVL_NONE    = -1;
const int8_t LVL_SAFE    = 0;
const int8_t LVL_WARNING = 1;
const int8_t LVL_DANGER  = 2;

const uint8_t BUZ_OFF = 0;
const uint8_t BUZ_INTERMITTENT = 1;
const uint8_t BUZ_CONTINUOUS = 2;

// ---- state ----
int8_t hostLevel = LVL_NONE;       // level commanded by the backend
bool hostLinkActive = false;       // a valid command arrived in the last HOST_TIMEOUT_MS
unsigned long lastHostMs = 0;

float distanceCm = 0.0;
bool sensorTimeout = false;
bool prevSensorTimeout = false;
int8_t sensorLevel = LVL_SAFE;
int8_t outputLevel = LVL_SAFE;     // LVL_NONE = all status LEDs off (sensor error)

uint8_t buzzMode = BUZ_OFF;
bool buzzSounding = false;
unsigned int buzzFreq = 0;
unsigned long buzzPhaseStart = 0;

unsigned long lastMeasureMs = 0;
unsigned long seq = 0;

char rxBuf[24];
uint8_t rxLen = 0;
bool rxOverflow = false;

char lcdShown0[17] = "";
char lcdShown1[17] = "";

// ---------------------------------------------------------------------
const char *levelName(int8_t lvl) {
  if (lvl == LVL_SAFE) return "SAFE";
  if (lvl == LVL_WARNING) return "WARNING";
  if (lvl == LVL_DANGER) return "DANGER";
  return "NONE";
}

int8_t levelFromDistance(float cm) {
  if (cm > SAFE_ABOVE_CM) return LVL_SAFE;
  if (cm >= DANGER_BELOW_CM) return LVL_WARNING;
  return LVL_DANGER;
}

void measureDistance() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);

  unsigned long duration = pulseIn(ECHO, HIGH, ECHO_TIMEOUT_US);
  if (duration == 0) {
    sensorTimeout = true;
  } else {
    sensorTimeout = false;
    distanceCm = duration * 0.0343 / 2;
    sensorLevel = levelFromDistance(distanceCm);
  }
}

// Decide LEDs and buzzer from the sensor level and the backend level.
void applyOutputs() {
  if (sensorTimeout) {
    outputLevel = hostLevel;                 // LVL_NONE when no backend level
  } else {
    outputLevel = sensorLevel;
    if (hostLevel != LVL_NONE && hostLevel > outputLevel) outputLevel = hostLevel;  // worst of
  }

  digitalWrite(GREEN,  outputLevel == LVL_SAFE    ? HIGH : LOW);
  digitalWrite(YELLOW, outputLevel == LVL_WARNING ? HIGH : LOW);
  digitalWrite(RED,    outputLevel == LVL_DANGER  ? HIGH : LOW);
  digitalWrite(BLUE, HIGH);                  // system active

  uint8_t mode = BUZ_OFF;
  if (outputLevel == LVL_WARNING) mode = BUZ_INTERMITTENT;
  else if (outputLevel == LVL_DANGER) mode = BUZ_CONTINUOUS;
  if (mode != buzzMode) {
    buzzMode = mode;
    buzzPhaseStart = millis();
    buzzSounding = false;                    // force the buzzer task to re-evaluate
    buzzFreq = 0;
    noTone(BUZZER);
  }
}

// Called every loop; never blocks.
void updateBuzzer() {
  unsigned long now = millis();
  if (buzzMode == BUZ_OFF) {
    if (buzzSounding) { noTone(BUZZER); buzzSounding = false; }
    return;
  }
  if (buzzMode == BUZ_CONTINUOUS) {
    if (!buzzSounding || buzzFreq != DANGER_TONE_HZ) {
      tone(BUZZER, DANGER_TONE_HZ);
      buzzSounding = true;
      buzzFreq = DANGER_TONE_HZ;
    }
    return;
  }
  // intermittent (WARNING)
  unsigned long period = WARN_BEEP_ON_MS + WARN_BEEP_OFF_MS;
  bool shouldSound = ((now - buzzPhaseStart) % period) < WARN_BEEP_ON_MS;
  if (shouldSound && !buzzSounding) {
    tone(BUZZER, WARN_TONE_HZ);
    buzzSounding = true;
    buzzFreq = WARN_TONE_HZ;
  } else if (!shouldSound && buzzSounding) {
    noTone(BUZZER);
    buzzSounding = false;
  }
}

void padTo16(char *s) {
  uint8_t n = strlen(s);
  while (n < 16) s[n++] = ' ';
  s[16] = '\0';
}

void updateLcd() {
  char l0[17];
  char l1[17];
  char num[10];

  if (sensorTimeout && outputLevel == LVL_NONE) {
    strcpy(l0, "SENSOR TIMEOUT");
    strcpy(l1, "CHECK SENSOR");
  } else {
    strcpy(l0, "STATUS: ");
    strcat(l0, levelName(outputLevel));
    if (sensorTimeout) {
      strcpy(l1, "SENSOR TIMEOUT");
    } else {
      dtostrf(distanceCm, 1, 1, num);
      strcpy(l1, "DIST: ");
      strcat(l1, num);
      strcat(l1, " cm");
    }
  }
  padTo16(l0);
  padTo16(l1);
  l0[15] = hostLinkActive ? '*' : ' ';      // '*' = backend link active

  if (strcmp(l0, lcdShown0) != 0) {
    lcd.setCursor(0, 0);
    lcd.print(l0);
    strcpy(lcdShown0, l0);
  }
  if (strcmp(l1, lcdShown1) != 0) {
    lcd.setCursor(0, 1);
    lcd.print(l1);
    strcpy(lcdShown1, l1);
  }
}

// DATA,<seq>,<dist_cm|NA>,<sensor>,<output>,<host>,<GYRB>,<buzzer>
void sendData() {
  Serial.print(F("DATA,"));
  Serial.print(seq);
  Serial.print(',');
  if (sensorTimeout) Serial.print(F("NA"));
  else Serial.print(distanceCm, 1);
  Serial.print(',');
  Serial.print(sensorTimeout ? "TIMEOUT" : levelName(sensorLevel));
  Serial.print(',');
  Serial.print(outputLevel == LVL_NONE ? "ERROR" : levelName(outputLevel));
  Serial.print(',');
  Serial.print(levelName(hostLevel));
  Serial.print(',');
  Serial.print(outputLevel == LVL_SAFE ? '1' : '0');
  Serial.print(outputLevel == LVL_WARNING ? '1' : '0');
  Serial.print(outputLevel == LVL_DANGER ? '1' : '0');
  Serial.print('1');                          // blue LED is always on while running
  Serial.print(',');
  if (buzzMode == BUZ_CONTINUOUS) Serial.println(F("CONTINUOUS"));
  else if (buzzMode == BUZ_INTERMITTENT) Serial.println(F("INTERMITTENT"));
  else Serial.println(F("OFF"));
}

void handleCommand(char *cmd) {
  for (char *p = cmd; *p; ++p) *p = toupper(*p);
  size_t n = strlen(cmd);
  while (n > 0 && cmd[n - 1] == ' ') cmd[--n] = '\0';

  bool ok = true;
  bool sendStatus = false;
  if      (strcmp(cmd, "SAFE") == 0)    hostLevel = LVL_SAFE;
  else if (strcmp(cmd, "WARNING") == 0) hostLevel = LVL_WARNING;
  else if (strcmp(cmd, "DANGER") == 0)  hostLevel = LVL_DANGER;
  else if (strcmp(cmd, "AUTO") == 0)    hostLevel = LVL_NONE;
  else if (strcmp(cmd, "PING") == 0)    { /* heartbeat */ }
  else if (strcmp(cmd, "STATUS") == 0)  sendStatus = true;
  else ok = false;

  if (!ok) {
    // Invalid input changes nothing and does not count as a heartbeat.
    Serial.print(F("ERR,BAD_CMD,"));
    Serial.println(cmd);
    return;
  }
  lastHostMs = millis();
  hostLinkActive = true;
  Serial.print(F("ACK,"));
  Serial.println(cmd);
  applyOutputs();                             // react immediately, not at the next measurement
  updateLcd();
  if (sendStatus) sendData();
}

void pollSerial() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      if (rxOverflow) {
        Serial.println(F("ERR,LINE_TOO_LONG"));
      } else if (rxLen > 0) {
        rxBuf[rxLen] = '\0';
        handleCommand(rxBuf);
      }
      rxLen = 0;
      rxOverflow = false;
    } else if (rxLen < sizeof(rxBuf) - 1) {
      rxBuf[rxLen++] = c;
    } else {
      rxOverflow = true;                      // drop the rest of this line
    }
  }
}

void checkHostTimeout() {
  if (hostLinkActive && (millis() - lastHostMs > HOST_TIMEOUT_MS)) {
    hostLinkActive = false;
    hostLevel = LVL_NONE;                     // fall back to sensor-only (standalone) mode
    Serial.println(F("INFO,HOST_TIMEOUT"));
    applyOutputs();
    updateLcd();
  }
}

void setup() {
  Serial.begin(9600);

  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);

  pinMode(GREEN, OUTPUT);
  pinMode(YELLOW, OUTPUT);
  pinMode(RED, OUTPUT);
  pinMode(BLUE, OUTPUT);

  pinMode(BUZZER, OUTPUT);

  lcd.init();
  lcd.backlight();

  lcd.setCursor(0, 0);
  lcd.print("FEDXCOLLISION");

  lcd.setCursor(0, 1);
  lcd.print("SYSTEM STARTING");

  digitalWrite(BLUE, HIGH);

  delay(2000);
  lcd.clear();

  Serial.println("FedXCollision System Started");
  Serial.print(F("BOOT,FEDX,"));
  Serial.println(PROTOCOL_VERSION);

  // Discard anything the PC sent while we were starting up.
  while (Serial.available() > 0) Serial.read();
}

void loop() {
  pollSerial();
  checkHostTimeout();
  updateBuzzer();

  unsigned long now = millis();
  if (now - lastMeasureMs >= MEASURE_INTERVAL_MS) {
    lastMeasureMs = now;
    measureDistance();

    if (sensorTimeout && !prevSensorTimeout) Serial.println(F("ERR,SENSOR_TIMEOUT"));
    if (!sensorTimeout && prevSensorTimeout) Serial.println(F("INFO,SENSOR_OK"));
    prevSensorTimeout = sensorTimeout;

    applyOutputs();
    updateLcd();
    seq++;
    sendData();
  }
}
