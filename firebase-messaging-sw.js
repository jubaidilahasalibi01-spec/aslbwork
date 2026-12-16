/* Service worker notifikasi (FCM). Taruh di folder yang sama dengan index.html di KEDUA situs Firebase Hosting. */
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js','https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');
firebase.initializeApp({
  apiKey:'AIzaSyCd3OEcXD5MCjEGfbVxwX3SagmMbFF-fc0',
  authDomain:'aslb-189b4.firebaseapp.com',
  projectId:'aslb-189b4',
  messagingSenderId:'28348072066',
  appId:'1:28348072066:web:eda232f21a9669eb35f49b'
});
var messaging=firebase.messaging();
/* Pesan dikirim sebagai "data saja", jadi tampilannya diatur di sini (tidak dobel). */
messaging.onBackgroundMessage(function(p){
  var d=p.data||{};
  return self.registration.showNotification(d.title||'Notifikasi',{
    body:d.body||'',tag:d.tag||'ntf',renotify:true,vibrate:[140,70,140],data:{url:d.url||'/'}
  });
});
self.addEventListener('notificationclick',function(e){
  e.notification.close();
  var u=(e.notification.data&&e.notification.data.url)||'/';
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(function(list){
    for(var i=0;i<list.length;i++){if('focus' in list[i])return list[i].focus()}
    return clients.openWindow(u);
  }));
});
