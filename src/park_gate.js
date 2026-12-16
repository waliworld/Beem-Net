'use strict';

class ParkGate {
    constructor(clock, options) {
        this.clock = clock || (() => { const t=process.hrtime();return t[0]*1000+t[1]/1e6; });
        this.maxAge = (options && options.maxAgeMs) || 2500;
        this.settle = options && options.settleMs !== undefined ? options.settleMs : 3000;
        this.speed = null;
        this.gear = null;
        this.speedAt = null;
        this.since = null;
        this.centerSince = null;
        this.zeroSince = null;
        this.testMaxAge = Math.min(this.maxAge, 1500);
        this.visible = false;
        this.onBlock = null;
        this.wasAllowed = false;
    }
    setVisible(visible) { this.visible=visible===true;return this.check(); }
    updateSpeed(raw) {
        const now = this.clock(), gap = now-this.speedAt;
        if (gap < 0 || gap > this.testMaxAge) this.zeroSince = null;
        if (gap < 0 || gap > this.maxAge) this.since = null;
        this.speed = Number.isInteger(raw) && raw >= 0 && raw < 65535 ? raw/64 : null;
        this.speedAt = now;
        return this.check();
    }
    updateGear(raw) {
        // VehicleInformation.statusGearboxDrive.statusActualStageDrive: P = 1.
        const gear = raw === 'P' || raw === 1 ? 'P' : raw === false ? false : null;
        if (this.gear === 'P' && gear !== 'P' && this.clock()-this.speedAt > this.maxAge) this.speed = null;
        this.gear = gear;
        return this.check();
    }
    unavailable() { this.speed=null;this.gear=null;return this.check(); }
    reason() {
        if (!this.visible) return 'Fahrzeugsignale nicht verfügbar';
        if (this.speed > 0 || this.gear === false) return 'Nur im Stand und in P';
        if (this.speed === null) return 'Warte auf Fahrzeuggeschwindigkeit';
        if (this.gear === null) return 'Warte auf Parksignal (P)';
        return null;
    }
    check() {
        const now = this.clock(), reason = this.reason();
        const age = now-this.speedAt;
        const stale = 'Fahrzeugsignale nicht aktuell';
        // An independent stationary test needs a continuous series of exact
        // zeros. A quiet or disconnected speed provider cannot establish it.
        if (!this.visible || this.speed !== 0 || this.gear === false || age < 0 || age > this.testMaxAge) {
            this.zeroSince = null;
        } else if (this.zeroSince === null) this.zeroSince = now;
        const stationaryMs = this.zeroSince === null ? 0 : now-this.zeroSince;
        const why = reason || (age < 0 || age > this.maxAge ? stale : null);
        // Some firmware sends a single zero and then only reports changes.
        // Accept that zero for the center display while the providers stay
        // available and the gearbox explicitly reports Park.
        const centerWhy = reason || (age < 0 || (age > this.maxAge && this.speed !== 0) ? stale : null);
        this.since = why ? null : this.since === null ? now : this.since;
        this.centerSince = centerWhy ? null : this.centerSince === null ? now : this.centerSince;
        const allowed = !why && now-this.since >= this.settle;
        const centerAllowed = !centerWhy && now-this.centerSince >= this.settle;
        const block = this.wasAllowed && !allowed;
        this.wasAllowed = allowed;
        if (block && this.onBlock) this.onBlock(why || 'Stand wird bestätigt');
        return {
            speed:this.speed, speedAge:this.speedAt===null?null:age, stationaryMs,
            stationary:stationaryMs>=5000, gear:this.gear,
            allowed, reason:why || (allowed ? null : 'Stand wird bestätigt'),
            centerAllowed, centerReason:centerWhy || (centerAllowed ? null : 'Stand wird bestätigt')
        };
    }
}
module.exports=ParkGate;
