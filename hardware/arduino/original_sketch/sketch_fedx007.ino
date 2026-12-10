#include <Wire.h>
#include <LiquidCrystal_I2C.h>

// LCD configuration
LiquidCrystal_I2C lcd(0x27, 16, 2);

// Ultrasonic sensor pins
#define TRIG 9
#define ECHO 10

// LED pins
#define GREEN 2
#define YELLOW 3
#define RED 4
#define BLUE 5

// Buzzer pin
#define BUZZER 8

void setup() {

  Serial.begin(9600);

  // Sensor configuration
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);

  // LED configuration
  pinMode(GREEN, OUTPUT);
  pinMode(YELLOW, OUTPUT);
  pinMode(RED, OUTPUT);
  pinMode(BLUE, OUTPUT);

  // Buzzer configuration
  pinMode(BUZZER, OUTPUT);

  // LCD initialization
  lcd.init();
  lcd.backlight();

  // Startup display
  lcd.setCursor(0, 0);
  lcd.print("FEDXCOLLISION");

  lcd.setCursor(0, 1);
  lcd.print("SYSTEM STARTING");

  // Blue LED indicates system ON
  digitalWrite(BLUE, HIGH);

  delay(2000);
  lcd.clear();

  Serial.println("FedXCollision System Started");
}

void loop() {

  // Generate ultrasonic trigger pulse
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);

  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);

  // Read ultrasonic echo
  unsigned long duration = pulseIn(ECHO, HIGH, 30000);

  // Handle sensor timeout
  if (duration == 0) {

    digitalWrite(GREEN, LOW);
    digitalWrite(YELLOW, LOW);
    digitalWrite(RED, LOW);

    noTone(BUZZER);

    lcd.setCursor(0, 0);
    lcd.print("SENSOR TIMEOUT  ");

    lcd.setCursor(0, 1);
    lcd.print("CHECK SENSOR    ");

    Serial.println("Sensor timeout");

    delay(300);
    return;
  }

  // Calculate distance in centimetres
  float distance = duration * 0.0343 / 2;

  Serial.print("Distance: ");
  Serial.print(distance);
  Serial.println(" cm");

  // SAFE CONDITION
  if (distance > 30) {

    digitalWrite(GREEN, HIGH);
    digitalWrite(YELLOW, LOW);
    digitalWrite(RED, LOW);

    noTone(BUZZER);

    lcd.setCursor(0, 0);
    lcd.print("STATUS: SAFE    ");

    lcd.setCursor(0, 1);
    lcd.print("DIST: ");
    lcd.print(distance, 1);
    lcd.print(" cm   ");

    Serial.println("SAFE");

  }

  // WARNING CONDITION
  else if (distance >= 15) {

    digitalWrite(GREEN, LOW);
    digitalWrite(YELLOW, HIGH);
    digitalWrite(RED, LOW);

    tone(BUZZER, 1000);

    lcd.setCursor(0, 0);
    lcd.print("STATUS: WARNING ");

    lcd.setCursor(0, 1);
    lcd.print("DIST: ");
    lcd.print(distance, 1);
    lcd.print(" cm   ");

    Serial.println("WARNING");

  }

  // DANGER CONDITION
  else {

    digitalWrite(GREEN, LOW);
    digitalWrite(YELLOW, LOW);
    digitalWrite(RED, HIGH);

    tone(BUZZER, 2000);

    lcd.setCursor(0, 0);
    lcd.print("STATUS: DANGER  ");

    lcd.setCursor(0, 1);
    lcd.print("DIST: ");
    lcd.print(distance, 1);
    lcd.print(" cm   ");

    Serial.println("DANGER");
  }

  delay(300);
}
