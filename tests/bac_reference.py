"""Independent BAC reference. Shares no code with the app.

Method: walk each night minute by minute. Alcohol counts in full the minute it
is logged. The body clears alcohol only while there is some to clear.

Cautious inputs, from the ranges in FBI TOX-216-01 (Ethanol Calculations):
  volume of distribution: low end, 0.58 L/kg men, 0.43 L/kg women
  elimination: low end, 0.010 g/100 mL per hour

Writes tests/fixtures/nights.json: 200 random nights and the BAC the app must
never read below. Run: python3 tests/bac_reference.py
"""
import json, os, random

ML_PER_OZ = 29.5735
ETHANOL_G_PER_ML = 0.78924
KG_PER_LB = 0.45359237
VD = {"m": 0.58, "f": 0.43}
CLEAR_PER_MIN = 0.010 / 60
# (oz, ABV): beers, wine, shots, cocktails and cans people actually order
POURS = [(12, 4.2), (12, 5), (16, 5), (16, 7), (20, 6.5), (5, 13), (8, 13), (1.5, 40), (3, 40), (4, 20), (12, 12), (12, 0.5)]

def bac_at(minute, drinks, weight_lb, sex):
    litres = weight_lb * KG_PER_LB * VD[sex]
    level = 0.0
    by_min = {}
    for t, oz, abv in drinks:
        by_min.setdefault(t, 0.0)
        by_min[t] += oz * ML_PER_OZ * abv / 100 * ETHANOL_G_PER_ML
    for m in range(0, minute + 1):
        if m > 0:
            level = max(0.0, level - CLEAR_PER_MIN)
        if m in by_min:
            level += by_min[m] / litres / 10   # g/L to g/100 mL
    return level

def night(rng):
    sessions, t = [], 0
    for _ in range(rng.choice([1, 1, 1, 2, 3])):
        start = t + rng.randint(0, 240)
        clock, drinks = start, []
        for _ in range(rng.randint(0, 9)):
            clock += rng.choice([0, 5, 20, 45, 90, 240, 400])
            drinks.append([clock, *rng.choice(POURS)])
        end = clock + rng.randint(0, 180)
        sessions.append({"start": start, "drinks": drinks, "end": end})
        t = end
    # read the last session while it is still open, before its end
    read = max(sessions[-1]["start"], sessions[-1]["end"])
    w, sex = rng.randint(95, 320), rng.choice("mf")
    every = [d for s in sessions for d in s["drinks"]]
    return {"weightLb": w, "sex": sex, "sessions": sessions, "readAt": read,
            "bac": round(bac_at(read, every, w, sex), 7)}

if __name__ == "__main__":
    rng = random.Random(20261231)
    out = os.path.join(os.path.dirname(__file__), "fixtures", "nights.json")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    nights = [night(rng) for _ in range(200)]
    with open(out, "w") as f:
        json.dump(nights, f, indent=None, separators=(",", ":"))
    print(len(nights), "nights,", sum(n["bac"] > 0.08 for n in nights), "over 0.08,",
          sum(len(n["sessions"]) > 1 for n in nights), "with more than one session")
