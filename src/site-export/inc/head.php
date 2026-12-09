<?php /* Partilhado por todas as páginas de exercícios: o mesmo <head> do site (index.php) + estilos e MathJax. */ ?>
	<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
	<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
	<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
	<link rel="manifest" href="/site.webmanifest">
	<link rel="mask-icon" href="/safari-pinned-tab.svg" color="#5bbad5">
	<meta name="msapplication-TileColor" content="#da532c">
	<meta name="theme-color" content="#ffffff">
	<meta name="twitter:card" content="summary_large_image">
	<meta name="twitter:site" content="@GEDaVinci">

	<link rel="preconnect" href="https://ajax.googleapis.com" crossorigin>
	<link rel="preconnect" href="https://code.jquery.com" crossorigin>
	<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
	<link rel="preconnect" href="https://pagead2.googlesyndication.com" crossorigin>
	<link rel="preconnect" href="https://www.googletagmanager.com" crossorigin>

	<script src="https://ajax.googleapis.com/ajax/libs/jquery/3.5.1/jquery.min.js" integrity="sha256-9/aliU8dGd2tb6OSsuzixeV4y/faTqgFtohetphbbj0=" crossorigin="anonymous"></script>

	<link rel="preload" href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.6/dist/css/bootstrap.min.css" as="style" onload="this.onload=null;this.rel='stylesheet'">
	<noscript><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.6/dist/css/bootstrap.min.css"></noscript>
	<link rel="preload" href="//code.jquery.com/ui/1.12.1/themes/base/jquery-ui.css" as="style" onload="this.onload=null;this.rel='stylesheet'">
	<noscript><link rel="stylesheet" href="//code.jquery.com/ui/1.12.1/themes/base/jquery-ui.css"></noscript>
	<link rel="stylesheet" href="/css/main.css">

	<script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.6/dist/js/bootstrap.bundle.min.js" integrity="sha384-j1CDi7MgGQ12Z7Qab0qlWQ/Qqz24Gc6BM0thvEMVjHnfYGF0rmFCozFSxQBxwHKO" crossorigin="anonymous" defer></script>
	<script src="/js/form-inscricao-aluno-2027.js" defer></script>

	<link rel="stylesheet" href="{{BASE}}assets/ex.css">
	<script>
	window.MathJax = {
	  tex: {
	    inlineMath: [["$", "$"], ["\\(", "\\)"]],
	    displayMath: [["$$", "$$"], ["\\[", "\\]"]],
	    processEscapes: true,
	    macros: { sen: "\\operatorname{sen}", tg: "\\operatorname{tg}", cotg: "\\operatorname{cotg}", arcsen: "\\operatorname{arcsen}", arctg: "\\operatorname{arctg}", Arg: "\\operatorname{Arg}" }
	  },
	  startup: { typeset: false },
	  // ui/safe filters \href, \style, etc. in the exam text.
	  loader: { load: ["ui/safe"] }
	};
	</script>
	<script defer src="https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-chtml.js"></script>
	<script defer src="{{BASE}}assets/ex.js"></script>
