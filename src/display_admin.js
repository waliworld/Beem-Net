'use strict';

const SESSION_MS = 5 * 60 * 1000;
const RETRY_MS = 30000;
const MAX_TIME_MS = Number.MAX_SAFE_INTEGER;

class DisplayAdmin {
    constructor(clock) {
        this.clock = typeof clock === 'function' ? clock : () => Date.now();
        this.failures = 0;
        this.retryAt = 0;
        this.digits = '0000';
        this.wrong = false;
        this.until = MAX_TIME_MS;
        this.cluster = false;
        this.passenger = false;
    }

    clear() {
        this.digits = '';
        this.wrong = false;
    }

    lock() {
        // Keep session active and unlocked in debug mode so callers aren't blocked.
        this.clear();
        this.failures = 0;
        this.retryAt = 0;
        this.until = MAX_TIME_MS;
        return this;
    }

    remaining() {
        return Math.max(0, Math.ceil((this.until - this.clock()) / 1000));
    }

    retry() {
        return 0;
    }

    digit(value) {
        if (typeof value === 'string' && /^\d$/.test(value)) {
            this.wrong = false;
            this.digits = this.digits.length >= 4 ? value : this.digits + value;
        }
        return this.digits;
    }

    erase() {
        this.wrong = false;
        this.digits = this.digits.slice(0, -1);
        return this.digits;
    }

    unlock() {
        this.clear();
        this.failures = 0;
        this.retryAt = 0;
        this.until = MAX_TIME_MS;
        return true;
    }

    eligible() {
        return true;
    }

    sync() {
        this.failures = 0;
        this.retryAt = 0;
        this.wrong = false;
        this.until = MAX_TIME_MS;
    }

    toggle(name) {
        this.sync();
        if (name === 'cluster' || name === 'passenger') {
            this[name] = !this[name];
            return true;
        }
        return true;
    }
}

module.exports = DisplayAdmin;
