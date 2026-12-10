// Host test harness for FedXCollision_Arduino.ino (tests only).
//
// Scripted mode (default): reads commands from stdin, simulated clock.
//   echo <microseconds>   set the HC-SR04 echo pulse length (0 = timeout)
//   send <text>           host -> Arduino line (newline appended)
//   run <ms>              run loop() for <ms> simulated milliseconds
//   state                 print LEDs, buzzer and LCD text
// Output lines: "TX:<serial line>" and "STATE ...".
//
// Realtime mode: harness --realtime <echo_file>
//   Serial is stdin/stdout (connect them to a pty), real clock, and the echo
//   pulse length is read from <echo_file> at every measurement.
#include <fcntl.h>
#include <poll.h>
#include <unistd.h>

#include <chrono>
#include <deque>
#include <fstream>
#include <iostream>
#include <thread>

#include "Arduino.h"

static bool g_realtime = false;
static unsigned long long g_sim_us = 0;
static std::chrono::steady_clock::time_point g_t0;
static unsigned long g_echo_us = 1000;
static std::string g_echo_file;
static std::deque<char> g_rx;
static std::string g_tx_line;
static int g_pins[20] = {0};
static unsigned int g_tone = 0;

HardwareSerial Serial;

static unsigned long long now_us() {
  if (!g_realtime) return g_sim_us;
  return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - g_t0).count();
}
static void advance_us(unsigned long long us) {
  if (g_realtime) std::this_thread::sleep_for(std::chrono::microseconds(us));
  else g_sim_us += us;
}
unsigned long millis() { return (unsigned long)(now_us() / 1000ULL); }
void delay(unsigned long ms) { advance_us(ms * 1000ULL); }
void delayMicroseconds(unsigned int us) { if (!g_realtime) g_sim_us += us; }
void pinMode(uint8_t, uint8_t) {}
void digitalWrite(uint8_t pin, uint8_t val) { if (pin < 20) g_pins[pin] = val; }
unsigned long pulseIn(uint8_t, uint8_t, unsigned long timeout_us) {
  if (g_realtime && !g_echo_file.empty()) {
    std::ifstream f(g_echo_file);
    unsigned long v;
    if (f >> v) g_echo_us = v;
  }
  if (g_echo_us == 0 || g_echo_us > timeout_us) { advance_us(timeout_us); return 0; }
  advance_us(g_echo_us);
  return g_echo_us;
}
void tone(uint8_t, unsigned int f) { g_tone = f; }
void noTone(uint8_t) { g_tone = 0; }
char *dtostrf(double v, signed char w, unsigned char p, char *out) { sprintf(out, "%*.*f", w, p, v); return out; }

int HardwareSerial::available() {
  if (g_realtime) {
    char b[64];
    ssize_t n = ::read(0, b, sizeof b);
    for (ssize_t i = 0; i < n; ++i) g_rx.push_back(b[i]);
  }
  return (int)g_rx.size();
}
int HardwareSerial::read() {
  if (g_rx.empty()) return -1;
  char c = g_rx.front();
  g_rx.pop_front();
  return (unsigned char)c;
}
void HardwareSerial::out(const char *s) {
  if (g_realtime) { ssize_t r = ::write(1, s, strlen(s)); (void)r; return; }
  for (; *s; ++s) {
    if (*s == '\r') continue;
    if (*s == '\n') { std::cout << "TX:" << g_tx_line << "\n"; g_tx_line.clear(); }
    else g_tx_line += *s;
  }
}

#include "FedXCollision_Arduino.ino"

static void print_state() {
  std::cout << "STATE leds=" << g_pins[GREEN] << g_pins[YELLOW] << g_pins[RED] << g_pins[BLUE]
            << " tone=" << g_tone << " lcd0=|" << lcd.buf[0] << "| lcd1=|" << lcd.buf[1] << "|\n";
}

int main(int argc, char **argv) {
  if (argc >= 2 && std::string(argv[1]) == "--realtime") {
    g_realtime = true;
    if (argc >= 3) g_echo_file = argv[2];
    g_t0 = std::chrono::steady_clock::now();
    fcntl(0, F_SETFL, fcntl(0, F_GETFL) | O_NONBLOCK);
    setup();
    while (true) {
      loop();
      struct pollfd p = {0, POLLIN, 0};
      poll(&p, 1, 1);
      if (p.revents & (POLLHUP | POLLERR)) break;
      if (getppid() == 1) break;
    }
    return 0;
  }
  setup();
  std::string cmd;
  while (std::cin >> cmd) {
    if (cmd == "echo") { std::cin >> g_echo_us; }
    else if (cmd == "send") {
      std::string line; std::getline(std::cin, line);
      if (!line.empty() && line[0] == ' ') line.erase(0, 1);
      for (char c : line) g_rx.push_back(c);
      g_rx.push_back('\n');
    } else if (cmd == "run") {
      unsigned long ms; std::cin >> ms;
      unsigned long long end = g_sim_us + ms * 1000ULL;
      while (g_sim_us < end) { loop(); g_sim_us += 1000; }
    } else if (cmd == "state") { print_state(); }
  }
  std::cout.flush();
  return 0;
}
