<?php /* Rodapé do site (footern.php na raiz) + os mesmos scripts do fim do index.php. */ ?>
<div class="py-12 py-lg-20 bkcinza">
	<?php $exFooter = $_SERVER['DOCUMENT_ROOT'] . '/footern.php'; if (is_file($exFooter)) { include $exFooter; } ?>
</div>
<script>
function loadGTM() {
  if (window.gtmLoaded) return;
  window.gtmLoaded = true;
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtm.js?id=GTM-K6HC36K';
  document.head.appendChild(s);
}
function loadGtag() {
  if (window.gtagLoaded) return;
  window.gtagLoaded = true;
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=G-TWZ0HH97LL';
  document.head.appendChild(s);
  window.dataLayer = window.dataLayer || [];
  function gtag(){ dataLayer.push(arguments); }
  window.gtag = gtag;
  gtag('js', new Date());
  gtag('config', 'G-TWZ0HH97LL');
}
function loadAds() {
  if (window.adsLoaded) return;
  window.adsLoaded = true;
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-9617133401675015';
  s.crossOrigin = 'anonymous';
  document.head.appendChild(s);
}
function loadAllAnalytics() { loadGTM(); loadGtag(); loadAds(); }
window.addEventListener('scroll', loadAllAnalytics, { once: true });
window.addEventListener('click', loadAllAnalytics, { once: true });

// Same as the site: the menu is transparent at the top and turns teal and fixed once the page scrolls.
if (window.jQuery) {
  $(window).on('scroll', function() {
    if ($(window).scrollTop() > 50) {
      $('.navbar').css({ 'position': 'fixed', 'top': '0', 'width': '100%', 'background': 'linear-gradient(135deg, #3cb9a7 0%, #57d0bd 100%)', 'z-index': '9999' });
    } else {
      $('.navbar').css({ 'position': '', 'background': '' });
    }
  });
}
</script>
<script>
document.addEventListener("DOMContentLoaded", function () {
  var botaoArquivo = document.querySelector('[data-id="arquivo"]');
  if (botaoArquivo && typeof arquivo === "function") botaoArquivo.addEventListener("click", arquivo);
});
</script>
