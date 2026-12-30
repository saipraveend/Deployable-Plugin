const int RELAY = 7, BUTTON = 2, LED = 13;
bool fan = false, forcedOff = false, hasBeenOff = false;
unsigned long offAt = 0, lastPrint = 0, changedAt = 0, forcedAt = 0;
int raw = HIGH, stable = HIGH;

void setFan(bool on) {
  if (fan && !on) { offAt = millis(); hasBeenOff = true; }
  fan = on;
  digitalWrite(RELAY, on ? HIGH : LOW);
}

void setup() {
  pinMode(RELAY, OUTPUT); pinMode(LED, OUTPUT); pinMode(BUTTON, INPUT_PULLUP);
  Serial.begin(9600);
}

void loop() {
  unsigned long now = millis();
  float t = analogRead(A0) * 500.0 / 1024.0 - 50.0;
  int b = digitalRead(BUTTON);
  if (b != raw) { raw = b; changedAt = now; }
  if (now - changedAt >= 20 && stable != raw) {
    stable = raw;
    if (stable == LOW) { forcedOff = !forcedOff; forcedAt = now; if (forcedOff) setFan(false); }
  }
  if (!forcedOff) {
    if (fan && t < 26) setFan(false);
    else if (!fan && t > 28 && (!hasBeenOff || now - offAt >= 10000)) setFan(true);
  }
  digitalWrite(LED, forcedOff && (now - forcedAt) % 1000 < 500);
  if (now - lastPrint >= 2000) { lastPrint += 2000; Serial.print("T="); Serial.println(t, 1); }
}
