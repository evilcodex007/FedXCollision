// Minimal host-side mock of the Arduino core, used ONLY by the automated
// tests to compile and exercise FedXCollision_Arduino.ino on a PC.
// It is not part of the firmware and is never uploaded to the board.
#pragma once
#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

typedef uint8_t byte;
#define HIGH 1
#define LOW 0
#define OUTPUT 1
#define INPUT 0
#define F(x) (x)

unsigned long millis();
void delay(unsigned long ms);
void delayMicroseconds(unsigned int us);
void pinMode(uint8_t pin, uint8_t mode);
void digitalWrite(uint8_t pin, uint8_t val);
unsigned long pulseIn(uint8_t pin, uint8_t state, unsigned long timeout_us);
void tone(uint8_t pin, unsigned int freq);
void noTone(uint8_t pin);
char *dtostrf(double val, signed char width, unsigned char prec, char *out);

class HardwareSerial {
 public:
  void begin(unsigned long) {}
  int available();
  int read();
  void print(const char *s) { out(s); }
  void print(char c) { char b[2] = {c, 0}; out(b); }
  void print(int v) { out(std::to_string(v).c_str()); }
  void print(unsigned int v) { out(std::to_string(v).c_str()); }
  void print(long v) { out(std::to_string(v).c_str()); }
  void print(unsigned long v) { out(std::to_string(v).c_str()); }
  void print(double v, int digits = 2) { char b[32]; snprintf(b, sizeof b, "%.*f", digits, v); out(b); }
  void println() { out("\r\n"); }
  template <typename T> void println(T v) { print(v); println(); }
  void println(double v, int digits) { print(v, digits); println(); }
  void out(const char *s);
};
extern HardwareSerial Serial;
