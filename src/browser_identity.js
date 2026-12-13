'use strict';
// Start from the running engine, including its real Chromium version.
function create(version){
    const userAgent=version&&version.userAgent;
    if(typeof userAgent!=='string'||!userAgent||userAgent.length>2048||/[\r\n\0]/.test(userAgent))throw new Error('Browser identity unavailable');
    return {userAgent};
}
function languages(locale){
    if(typeof locale!=='string'||!(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(locale)))throw new Error('Invalid browser locale');
    const language=locale.split('-')[0];
    return language===locale?[locale]:[locale,language];
}
function localeOverride(locale){
    return {userAgent:'',acceptLanguage:languages(locale).map((language,index)=>language+(index?';q=0.9':'')).join(',')};
}
function siteOverride(locale,tablet,userAgent){
    const params=localeOverride(locale);
    if(!tablet)return params;
    // Chromium's reduced Android tablet UA omits the phone-only Mobile
    // token. Keep its own brands and versions, including high-entropy hints.
    const native=create({userAgent}).userAgent;
    if(!/^Mozilla\/5\.0 \([^)]+\).* Chrome\/[\d.]+ /.test(native))throw Error('Browser identity unavailable');
    params.userAgent=native.replace(/\([^)]+\)/,'(Linux; Android 10; K)');
    params.userAgentMetadata={platform:'Android',platformVersion:'10.0.0',architecture:'',model:'',mobile:false,formFactors:['Tablet']};
    return params;
}
module.exports={create,languages,localeOverride,siteOverride};
