// Host-test stub of LiquidCrystal_I2C: keeps a 16x2 text buffer.
#pragma once
#include "Arduino.h"
class LiquidCrystal_I2C {
 public:
  char buf[2][17];
  int col = 0, row = 0;
  LiquidCrystal_I2C(uint8_t, uint8_t, uint8_t) { clear(); }
  void init() {}
  void backlight() {}
  void clear() { for (auto &r : buf) { memset(r, ' ', 16); r[16] = 0; } col = row = 0; }
  void setCursor(int c, int r) { col = c; row = r; }
  void print(const char *s) { while (*s) { if (col < 16 && row < 2) buf[row][col] = *s; ++col; ++s; } }
  void print(double v, int digits = 2) { char b[32]; snprintf(b, sizeof b, "%.*f", digits, v); print(b); }
};
