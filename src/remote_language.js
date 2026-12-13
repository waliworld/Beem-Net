'use strict';

const {translate}=require('./browser_locale');

function phoneLanguage(header){
    let language='en', best=0;
    for(const range of String(header||'').split(',')){
        const [tag,quality]=range.trim().toLowerCase().split(';');
        const primary=tag.split('-')[0];
        if(!['en','de'].includes(primary))continue;
        const match=quality&&/^q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.exec(quality.trim());
        const weight=quality===undefined?1:match?Number(match[1]):0;
        if(weight>best){language=primary;best=weight;}
    }
    return language;
}

function phoneText(language){
    const text=(english,german)=>language==='de'?german:english;
    return {
        markup:(english,german)=>text(english,german).replace(/[&<>"']/g,character=>({
            '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
        })[character]),
        literal:(english,german)=>JSON.stringify(text(english,german)).replace(/[<\u2028\u2029]/g,character=>
            '\\u'+('0000'+character.charCodeAt(0).toString(16)).slice(-4))
    };
}

const errors={
    'bad request':'Bad request','forbidden':'Access denied','not found':'Not found',
    'Diese Verbindung ist beendet. Am Browser einen neuen QR-Code anzeigen.':'This connection has ended. Open a new QR code in Beem-Net.',
    'Dieser QR-Code ist abgelaufen. Am Browser einen neuen QR-Code anzeigen.':'This QR code has expired. Open a new one in Beem-Net.',
    'Verbindung abgelaufen':'Connection expired',
    'Fremder Ursprung':'Request from a different origin',
    'Ungueltiger Dateiname':'Invalid filename',
    'Ungültige Anfrage':'Invalid request',
    'Ungültige Aktion':'Invalid action',
    'Unbekannte Aktion':'Unknown action',
    'Unbekannte Taste':'Unknown key',
    'Ungültige Position':'Invalid position',
    'Ungueltige Position':'Invalid position',
    'Ungueltige Bewegung':'Invalid gesture',
    'Ungültiger Bildlauf':'Invalid scroll input',
    'Nur HTTP- und HTTPS-Adressen koennen geoeffnet werden':'Only HTTP and HTTPS addresses can be opened',
    'Text fehlt oder ist zu lang (maximal 64 KiB)':'Text is empty or exceeds 64 KiB',
    'Browser nicht im Vordergrund':'Open Beem-Net on iDrive first',
    'Browser nicht gestartet':'Beem-Net has not started',
    'Öffne zuerst eine Seite in Beem-Net':'Open a page in Beem-Net first',
    'Browser nicht freigegeben':'Beem-Net is unavailable',
    'Tab nicht vorhanden':'Tab not found',
    'HTTP- oder HTTPS-Adresse erforderlich':'Enter an HTTP or HTTPS address',
    'Browserstart abgebrochen':'Beem-Net startup was cancelled',
    'Browser-Pipe geschlossen':'The browser connection closed',
    'Browser-Pipe beendet':'The browser connection ended',
    'download-storage-invalid':'Download storage is unavailable',
    'download-metadata-failed':'Download details could not be saved',
    'download-page-changed':'The download page changed',
    'download-list-full':'The download list is full',
    'download-quota':'Download storage limit reached',
    'file-storage-unavailable':'File storage is unavailable'
};
const germanErrors={
    'bad request':'Ungültige Anfrage','forbidden':'Zugriff verweigert','not found':'Nicht gefunden',
    'download-storage-invalid':'Download-Speicher ist nicht verfügbar',
    'download-metadata-failed':'Download-Daten konnten nicht gespeichert werden',
    'download-page-changed':'Die Download-Seite wurde gewechselt',
    'download-list-full':'Die Download-Liste ist voll',
    'download-quota':'Download-Speicherlimit erreicht',
    'file-storage-unavailable':'Dateispeicher ist nicht verfügbar'
};
function phoneMessage(message,language){
    if(language==='de'&&Object.prototype.hasOwnProperty.call(germanErrors,message))return germanErrors[message];
    if(language==='en'&&Object.prototype.hasOwnProperty.call(errors,message))return errors[message];
    return translate(message,language);
}

module.exports={phoneLanguage,phoneText,phoneMessage};
