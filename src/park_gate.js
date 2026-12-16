'use strict';

class ParkGate {
    constructor(clock, options = {}) {
        this.clock = typeof clock === 'function' ? clock : () => Date.now();
        this.maxAge = (options && options.maxAgeMs) ?? 2500;
        this.settle = (options && options.settleMs) ?? 3000;
        this.testMaxAge = Math.min(this.maxAge, 1500);

        this.speed = 0;
        this.gear = 'P';
        this.speedAt = this.clock();
        this.since = this.speedAt;
        this.centerSince = this.speedAt;
        this.zeroSince = this.speedAt;
        this.visible = true;
        this.onBlock = null;
        this.wasAllowed = true;
    }

    setVisible() {
        this.visible = true;
        return this.check();
    }

    updateSpeed(raw) {
        this.speed = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
        this.speedAt = this.clock();
        return this.check();
    }

    updateGear(raw) {
        this.gear = raw ?? 'P';
        return this.check();
    }

    unavailable() {
        return this.check();
    }

    reason() {
        return null;
    }

    check() {
        const now = this.clock();
        const age = this.speedAt === null ? 0 : Math.max(0, now - this.speedAt);
        const stationaryMs = Math.max(this.settle, 5000);

        this.wasAllowed = true;

        return {
            speed: this.speed,
            speedAge: age,
            stationaryMs,
            stationary: true,
            gear: this.gear,
            allowed: true,
            reason: null,
            centerAllowed: true,
            centerReason: null
        };
    }
}

module.exports = ParkGate;
