// Watering pump: one press waters once.
const int BUTTON = 2;    // to ground
const int PUMP = 7;      // relay, HIGH = on
const int LED = 13;

const int WATER_MS = 3000;
const int REST_MS = 1000;

const int BOUNCE_MS = 25;

unsigned long lastPress = 0;
unsigned long pumpStart = 0;
int count = 0;
bool running = false;
int before = HIGH;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(PUMP, OUTPUT);
  pinMode(LED, OUTPUT);
  Serial.begin(9600);
  Serial.println("ready");
}

void loop() {
  unsigned long now = millis();
  int b = digitalRead(BUTTON);

  static int raw = HIGH;
  if (b != raw) {
    raw = b;
    lastPress = now;
  }
  if (now - lastPress < BOUNCE_MS) b = before;

  if (b == LOW && before == HIGH) {
    if (!running) {
      running = true;
      pumpStart = now;
      digitalWrite(PUMP, HIGH);
      count++;
      Serial.print("watering ");
      Serial.println(count);
    } else {
      // pressed while running: water once more afterwards
      count++;
    }
  }
  before = b;

  if (running && now - pumpStart >= WATER_MS) {
    digitalWrite(PUMP, LOW);
    delay(REST_MS);
    static int done = 0;
    done++;
    if (done < count) {
      pumpStart = millis();
      digitalWrite(PUMP, HIGH);
      Serial.print("watering ");
      Serial.println(done + 1);
    } else {
      running = false;
    }
  }

  digitalWrite(LED, (now / 500) % 2);
}
