import {defaultCycle as CYCLE_DEFAUT, defaultFormula, dateKey, compileFormula, evaluerAlgo, generateMonth, detecterBornesMois, tallyBadges} from "./rotation.mjs";
import {storageKey as STORAGE_KEY, rollbackKey, maxBytes, encode, decode, replace} from "./configuration.mjs";

function escapeHtml(value) {
  const entities = {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"};
  return String(value).replace(/[&<>"']/g,c=>entities[c]);
}

(function(){
  'use strict';

  const emptyMap = () => Object.create(null);

  var cycleActuel=[].concat(CYCLE_DEFAUT);
  var badgesParPersonne=emptyMap();
  var plageCourante=null;
  var donneesGenerales=[];
  var equipesMois=[];
  var modifsServices=emptyMap(); // dateKey -> nom du service (quand on transforme un off en conv)
  var retours5em=emptyMap(); // {type: {dateKey: [prenom,...]}}, type: "D", "Nd,N", "A\u00b2,A"
  var compteurs5em=emptyMap(); // {type: {prenom: compteur}}
  var absences=emptyMap();
  var formuleCustomMode=false;
   // {prenom: {dateKey: true,...}}
  var utiliserFormuleAlternative=emptyMap(); // nbPersonnes -> true/false ou index
  var formuleSpeciale=emptyMap(); // nbPersonnes -> true pour utiliser une nouvelle formule trouvée

  var premierServiceSaisi=0;
  let blockedSave = false;
  function chargerStockage(){
    try{
      const saved=localStorage.getItem(STORAGE_KEY);
      const d=saved===null ? null : decode(saved);
      if(d){
        if(d.cycle) cycleActuel=d.cycle;
        if(d.prenoms) document.getElementById("prenoms").value=d.prenoms.join("\n");
        if(d.dateDebut) document.getElementById("dateDebut").value=d.dateDebut;
        document.getElementById("titreTableau").value=d.titre;
        document.getElementById("titrePrincipal").value=d.titrePrincipal;
        premierServiceSaisi=d.premierService;
        if(d.dateCreation){
          var el=document.getElementById("dateCreationLabel");
          if(el) el.textContent="Créé le "+d.dateCreation;
        }
        if(d.badges) badgesParPersonne=d.badges;
        if(d.donnees){
          // Restaurer les objets Date
          donneesGenerales=d.donnees.map(function(r){
            return {date:new Date(r.date+"T00:00:00"),indexService:r.indexService,service:r.service,seqService:r.seqService,badges:r.badges||{},formule:r.formule||""};
          });
        }
        if(d.plage) plageCourante=d.plage;
        if(d.algo){
          var el=document.getElementById("algoBadge");
          if(el) el.value=d.algo;
        }
        if(d.equipesMois) equipesMois=d.equipesMois;
        if(d.modifsServices) modifsServices=d.modifsServices;
        if(d.retours5em) retours5em=d.retours5em;
        if(d.compteurs5em) compteurs5em=d.compteurs5em;
        if(d.absences) absences=d.absences;


        if(d.utiliserFormuleAlternative) utiliserFormuleAlternative=d.utiliserFormuleAlternative;
        if(d.formuleSpeciale) formuleSpeciale=d.formuleSpeciale;
        if(d.formuleCustomMode) formuleCustomMode=d.formuleCustomMode;
      }
    }catch(e){
      blockedSave = true;
      alert("La configuration locale n’a pas pu être lue. Elle n’a pas été écrasée. Importez un fichier valide ou réinitialisez le planning.");
    }
  }

  function sauverStockage(){
    if (blockedSave || !formuleValide()) return;
    try{
      var p=lirePrenoms();
      var t=document.getElementById("titreTableau").value;
      var dd=document.getElementById("dateDebut").value;
      // Convertir les Date en cha\u00eenes ISO pour JSON
      var donneesClean=donneesGenerales.map(function(r){
        return {date:r.date instanceof Date?dateKey(r.date):r.date,indexService:r.indexService,service:r.service,seqService:r.seqService,badges:r.badges||{},formule:r.formule||''};
      });
      var dateCreationLabel=document.getElementById("dateCreationLabel");
    var dateCreationStr=dateCreationLabel?dateCreationLabel.textContent.replace("Créé le ",""):"";
    const encoded=encode({cycle:cycleActuel,prenoms:p,dateDebut:dd,titre:t,titrePrincipal:document.getElementById("titrePrincipal").value,premierService:lirePremierService()||0,dateCreation:dateCreationStr,formuleCustomMode:document.getElementById("formuleToggle").checked,badges:badgesParPersonne,donnees:donneesClean,plage:plageCourante,algo:lireAlgo(),equipesMois:equipesMois,modifsServices:modifsServices,retours5em:retours5em,compteurs5em:compteurs5em,absences:absences,utiliserFormuleAlternative:utiliserFormuleAlternative,formuleSpeciale:formuleSpeciale});
    decode(encoded);
    localStorage.setItem(STORAGE_KEY,encoded);
    }catch(e){
      const notice=document.getElementById("storage-error");
      notice.textContent="Planning non enregistré : "+e.message;
      notice.hidden=false;
      return;
    }
    document.getElementById("storage-error").hidden=true;
  }

  function lirePrenoms(){return document.getElementById("prenoms").value.split("\n").map(function(s){return s.trim()}).filter(Boolean)}
  function lireDateDebut(){return document.getElementById("dateDebut").value}
  function lirePremierService(){return parseInt(document.getElementById("premierService").value,10)}
  function lireCycle(){
    var inps=document.querySelectorAll("#cycleContainer input");
    return Array.prototype.map.call(inps,function(i){return i.value.trim()});
  }

  function meilleurMultiplicateur(nbPersonnes){
    // Toutes les configurations par taille: [ [M, D, extra, label], ... ]
    // La première est la principale, les suivantes sont les alternatives
    var toutesConfigs={
      3: [[1,1,'','Principale']],
      4: [[2,2,'spec4','Principale']],
      5: [[2,1,'','Principale']],
      6: [[4,1,'f20','Spéciale']],
      7: [[3,1,'f20','Spéciale']],
      8: [[4,2,'f18','Recherche']],
      9: [[4,1,'','Spéciale']],
      10: [[1,2,'f8','Principale']],
      11: [[1,2,'f4','Alternative']],
      12: [[4,1,'f20','Spéciale']],
      13: [[1,1,'','Principale']],
      14: [[2,7,'f8','Alternative']],
      15: [[3,1,'f4','Alternative']]
    };

    var configs=toutesConfigs[nbPersonnes]||[[1,1,'','Principale']];
    var index=utiliserFormuleAlternative[nbPersonnes];
    if(typeof index!=='number') index=0;
    if(index>=configs.length) index=0;

    var config=configs[index];
    return {M:config[0], D:config[1], extra:config[2], label:config[3], total:configs.length, index:index};
  }

  function mettreAJourFormuleAlgo(){
    // Vider le texte d'info (plus utilisé)
    var info=document.getElementById("formuleInfo");
    if(info) info.textContent="";
    var nbP=lirePrenoms().length;
    if(nbP<2) return;
    var opt=meilleurMultiplicateur(nbP);
    var M=opt.M;
    var D=opt.D;
    var extra=opt.extra;
    var el=document.getElementById("algoBadge");

    if(el){
      var formule;
      if(nbP===4 && !utiliserFormuleAlternative[nbP]){
        formule="1 + (depart + (seqService + Math.floor(seqService / 4)) % 4 + Math.floor(seqService / 8)) % nbPersonnes";
      }else{
        var base="1 + (depart + seqService * "+M+" + Math.floor(seqService / "+D+")";
        if(extra) base+=" + Math.floor(seqService / "+extra.replace('f','')+")";
        formule=base+") % nbPersonnes";
      }
      if(el.value.indexOf("depart")>=0 || el.value.indexOf("seqService")>=0){
        if(!document.getElementById("formuleToggle").checked){
          el.value=formule;
        }
      }
    }
    var selector=document.getElementById("formuleSelector");
    if(selector){
      var opt=meilleurMultiplicateur(nbP);
      var total=opt.total||1;
      var index=opt.index||0;
      var toutesConfigs={
        3: [['P','Principale']],
        4: [['P','Principale']],
        5: [['P','Principale']],
        6: [['S','Spéciale']],
        7: [['S','Spéciale']],
        8: [['R','Recherche']],
        9: [['S','Spéciale']],
        10: [['P','Principale']],
        11: [['A','Alternative']],
        12: [['S','Spéciale']],
        13: [['P','Principale']],
        14: [['A','Alternative']],
        15: [['A','Alternative']]
      };
      var labels=toutesConfigs[nbP]||[['P','Principale']];
      if(total>1){
        selector.style.display="inline-flex";
        selector.innerHTML="";
        var labelFormule=document.createElement("span");
        labelFormule.style.cssText="font-size:clamp(8px,1.1vw,11px);color:var(--gray);margin-right:clamp(2px,.3vw,4px);line-height:1.8";
        labelFormule.textContent="F:";
        selector.appendChild(labelFormule);
        for(var i=0;i<total;i++){
          var btn=document.createElement("button");
          var estActif=(i===index);
          btn.textContent=labels[i][0];
          btn.title=labels[i][1];
          btn.style.cssText=estActif
            ? "background:var(--primary);color:#fff;border:none;border-radius:var(--radius);padding:clamp(1px,.2vw,3px) clamp(3px,.4vw,6px);font-size:clamp(8px,1.1vw,11px);cursor:pointer;font-weight:600"
            : "background:var(--gray-light);color:var(--gray-dark);border:none;border-radius:var(--radius);padding:clamp(1px,.2vw,3px) clamp(3px,.4vw,6px);font-size:clamp(8px,1.1vw,11px);cursor:pointer";
          btn.dataset.index=i;
          (function(idx){
            btn.addEventListener("click",function(){
              utiliserFormuleAlternative[nbP]=idx;
              sauverStockage();
              mettreAJourFormuleAlgo();
              if(donneesGenerales.length>0){
                var p=lirePrenoms();
                afficherTableau(p,donneesGenerales,lireCycle());
                afficherStatistiques(p,donneesGenerales,lireCycle());
              }
            });
          })(i);
          selector.appendChild(btn);
        }
      }else{
        selector.style.display="none";
        selector.innerHTML="";
      }
    }
    var info=document.getElementById("formuleInfo");
    if(info){
      info.textContent="";
    }
  }

  function initSelectPremierService(){
    var sel=document.getElementById("premierService");
    var ancienneValeur=sel.value;
    sel.innerHTML="";
    cycleActuel.forEach(function(s,i){
      var o=document.createElement("option");
      o.value=i;
      o.textContent=s;
      sel.appendChild(o);
    });
    if(sel.options.length>0){
      // Restaurer l'ancienne s\u00e9lection si elle existe encore
      if(ancienneValeur && sel.querySelector("option[value='"+ancienneValeur+"']")){
        sel.value=ancienneValeur;
      }else{
        sel.selectedIndex=0;
      }
    }
  }

  function initCycleEditable(){
    var c=document.getElementById("cycleContainer");
    c.innerHTML="";
    cycleActuel.forEach(function(s,i){
      var inp=document.createElement("input");
      inp.type="text";
      inp.value=s;
      inp.dataset.index=i;
      inp.addEventListener("input",function(){
        var index=parseInt(this.dataset.index);
        var ancien=cycleActuel[index];
        var nouveau=this.value.trim();
        cycleActuel[index]=nouveau;
        initSelectPremierService();
        // Ne pas modifier les donn\u00e9es existantes, seulement les nouveaux mois
        sauverStockage();
      });
      c.appendChild(inp);
    });
    initSelectPremierService();
  }

  function genererDonneesMois(start, first, cycle, count, formula){
    return generateMonth(start,first,cycle,count||0,formula||lireAlgo(),lirePrenoms(),badgesParPersonne);
  }
  function lireAlgo(){
    return document.getElementById("algoBadge").value.trim() || defaultFormula;
  }
  function formuleValide() {
    const notice = document.getElementById("formula-error");
    try {
      compileFormula(lireAlgo());
      notice.hidden = true;
      return true;
    } catch (e) {
      notice.textContent=e.message;
      notice.hidden=false;
      return false;
    }
  }

  function nbPersonnesPourDate(dateKey){
    // Trouver l'index du mois dans donneesGenerales
    var idxMois=0;
    var moisCourant=-1;
    for(var i=0;i<donneesGenerales.length;i++){
      var dk=donneesGenerales[i].date.getFullYear()+"-"+String(donneesGenerales[i].date.getMonth()+1).padStart(2,"0")+"-"+String(donneesGenerales[i].date.getDate()).padStart(2,"0");
      // D\u00e9tecter les changements de mois
      var mm=donneesGenerales[i].date.getMonth();
      if(mm!==moisCourant){
        if(i>0) idxMois++;
        moisCourant=mm;
      }
      if(dk===dateKey){
        if(idxMois<equipesMois.length&&equipesMois[idxMois]&&equipesMois[idxMois].length>0){
          return {nb:equipesMois[idxMois].length, idxMois:idxMois};
        }
        return {nb:lirePrenoms().length, idxMois:-1};
      }
    }
    return {nb:lirePrenoms().length, idxMois:-1};
  }

  function calculerBadge(prenom,seqService,dateKey){
    if(seqService<0) return "";
    if(!badgesParPersonne[prenom]){
      badgesParPersonne[prenom]={depart:0,modifs:{}};
    }
    // V\u00e9rifier si un badge stock\u00e9 existe dans donneesGenerales
    for(var i=0;i<donneesGenerales.length;i++){
      var dk=donneesGenerales[i].date.getFullYear()+"-"+String(donneesGenerales[i].date.getMonth()+1).padStart(2,"0")+"-"+String(donneesGenerales[i].date.getDate()).padStart(2,"0");
      if(dk===dateKey && donneesGenerales[i].badges && donneesGenerales[i].badges[prenom]!==undefined){
        var badgeStocke=donneesGenerales[i].badges[prenom];
        // V\u00e9rifier si l'utilisateur a modifi\u00e9 ce badge
        var info=badgesParPersonne[prenom];
        if(info.modifs && info.modifs[dateKey]!==undefined){
          return info.modifs[dateKey];
        }
        return badgeStocke;
      }
    }
    var info=badgesParPersonne[prenom];
    if(info.modifs && info.modifs[dateKey]!==undefined){
      return info.modifs[dateKey];
    }
    var resNb=nbPersonnesPourDate(dateKey);
    var nbP=resNb.nb;
    var idxMois=resNb.idxMois;
    if(nbP===0) return "";
    var depart=info.depart;
    if(idxMois>=0&&idxMois<equipesMois.length&&equipesMois[idxMois]){
      var pos=equipesMois[idxMois].indexOf(prenom);
      if(pos!==-1) depart=pos;
    }

    var formule=lireAlgo();
    var jour=parseInt(dateKey.split("-")[2],10);
    var jourSem=new Date(dateKey+"T00:00:00").getDay();
    var res=evaluerAlgo(formule,depart,seqService,nbP,dateKey,jour,jourSem);
    return res!==""?res:"";
  }
  function genererPlanning(){
    var prenoms=lirePrenoms();
    if(prenoms.length<1){alert("Ajoutez au moins un pr\u00e9nom.");return}
    var dateDebut=lireDateDebut();
    if(!dateDebut){alert("Choisissez une date de d\u00e9but.");return}
    var premierServiceIdx=lirePremierService();
    var cycle=lireCycle();
    cycleActuel=cycle;

    // Initialiser les badges pour chaque personne avant de g\u00e9n\u00e9rer
    prenoms.forEach(function(p,i){
      if(!badgesParPersonne[p]){
        badgesParPersonne[p]={depart:i,modifs:{}};
      }else if(badgesParPersonne[p].depart===undefined){
        badgesParPersonne[p].depart=i;
      }
    });

    var donnees=genererDonneesMois(dateDebut,premierServiceIdx,cycle,0,lireAlgo());
    donneesGenerales=donnees;
    plageCourante={debut:dateDebut,fin:dateKey(new Date(new Date(dateDebut+"T00:00:00").getFullYear(),new Date(dateDebut+"T00:00:00").getMonth()+1,0))};

    // Enregistrer la date de création
    var maintenant=new Date();
    var dateCreation=String(maintenant.getDate()).padStart(2,"0")+"/"+String(maintenant.getMonth()+1).padStart(2,"0")+"/"+maintenant.getFullYear();
    var el=document.getElementById("dateCreationLabel");
    if(el) el.textContent="Créé le "+dateCreation;

    equipesMois=[prenoms.slice()];

    // Les personnes conservent leur position de d\u00e9part (pas de r\u00e9initialisation)
    var nbP=prenoms.length;
    prenoms.forEach(function(p,i){
      if(!badgesParPersonne[p]){
        // Nouvelle personne : d\u00e9marre la rotation \u00e0 son index
        badgesParPersonne[p]={depart:i % nbP,modifs:{}};
      }
      // Personne existante : on garde son badgesParPersonne[p].depart (pas de r\u00e9init)
    });

    // Pour ceux qui n'avaient pas encore de position, on la fixe
    // On d\u00e9termine le premier jour travaill\u00e9 pour aligner les d\u00e9parts
    var premierTravaille=-1;
    for(var i=0;i<donnees.length;i++){
      if(cycle[donnees[i].indexService]!=="off"){premierTravaille=i;break;}
    }

    afficherTableau(prenoms,donnees,cycle);
    afficherStatistiques(prenoms,donnees,cycle);
    document.getElementById("tableauCard").style.display="block";
    document.getElementById("btnGenerer").disabled=true;
    document.getElementById("btnGenerer").style.opacity="0.5";
    document.getElementById("btnGenerer").style.cursor="not-allowed";
    document.getElementById("btnMoisSuivant").style.display="inline-block";
    document.getElementById("btnRetourDouble").style.display="inline-block";
    document.getElementById("btnExporter").style.display="inline-block";
    // D\u00e9sactiver le s\u00e9lecteur de premier service et la date de d\u00e9but
    document.getElementById("premierService").disabled=true;
    document.getElementById("premierService").style.opacity="0.5";
    document.getElementById("premierService").style.cursor="not-allowed";
    document.getElementById("dateDebut").disabled=true;
    document.getElementById("dateDebut").style.opacity="0.5";
    document.getElementById("dateDebut").style.cursor="not-allowed";
    mettreAJourBoutonMois();
    sauverStockage();
  }

  function annulerDernierMois(){
    if(equipesMois.length<=1) return;
    if(!confirm("Annuler le dernier mois généré ?\nLes modifications (conv, badges) de ce mois seront perdues.")) return;
    // D\u00e9tecter les bornes
    var bornes=detecterBornesMois(donneesGenerales);
    var dernierMois=bornes[bornes.length-1];
    // Supprimer les donn\u00e9es du dernier mois
    donneesGenerales=donneesGenerales.slice(0,dernierMois.debut);
    equipesMois.pop();
    // Mettre \u00e0 jour l'affichage
    var prenoms=lirePrenoms();
    if(donneesGenerales.length>0){
      afficherTableau(prenoms,donneesGenerales,cycleActuel);
      afficherStatistiques(prenoms,donneesGenerales,cycleActuel);
      mettreAJourBoutonMois();
    }else{
      document.getElementById("tableInner").innerHTML="";
      document.getElementById("statsCard").style.display="none";
      document.getElementById("btnMoisSuivant").style.display="none";
      document.getElementById("btnAnnulerMois").style.display="none";
      document.getElementById("btnGenerer").disabled=false;
      document.getElementById("btnGenerer").style.opacity="1";
      document.getElementById("btnGenerer").style.cursor="pointer";
    }
    sauverStockage();
  }

  function mettreAJourBoutonMois(){
    var btn=document.getElementById("btnMoisSuivant");
    var btnAnnuler=document.getElementById("btnAnnulerMois");
    var hint=document.getElementById("prenomsHint");
    if(donneesGenerales.length===0){
      btn.style.display="none";
      if(btnAnnuler)btnAnnuler.style.display="none";
      if(hint)hint.textContent="";
      return;
    }
    var derniere=donneesGenerales[donneesGenerales.length-1].date;
    var prochainMois=new Date(derniere.getFullYear(),derniere.getMonth()+1,1);
    var moisNoms=["janvier","f\u00e9vrier","mars","avril","mai","juin","juillet","ao\u00fbt","septembre","octobre","novembre","d\u00e9cembre"];
    btn.textContent="G\u00e9n\u00e9rer "+moisNoms[prochainMois.getMonth()];
    btn.style.display="inline-block";
    if(btnAnnuler){
      btnAnnuler.style.display=equipesMois.length>1?"inline-block":"none";
    }
    if(hint)hint.textContent="\u2014 modifiez ici avant de g\u00e9n\u00e9rer "+moisNoms[prochainMois.getMonth()];
  }

  function ouvrirExport(){
    document.getElementById("exportModal").style.display="block";
    document.getElementById("exportResult").innerHTML="";

    // Remplir le s\u00e9lecteur de mois
    var select=document.getElementById("exportMoisSelect");
    select.innerHTML="";
    var moisAbr=["Jan","F\u00e9v","Mar","Avr","Mai","Juin","Juil","Ao\u00fbt","Sep","Oct","Nov","D\u00e9c"];
    var bornes=detecterBornesMois(donneesGenerales);
    var optAll=document.createElement("option");
    optAll.value="-1";
    optAll.textContent="Tous les mois";
    select.appendChild(optAll);
    for(var i=0;i<bornes.length;i++){
      var r=donneesGenerales[bornes[i].debut];
      var opt=document.createElement("option");
      opt.value=i;
      opt.textContent=moisAbr[r.date.getMonth()]+" "+r.date.getFullYear();
      select.appendChild(opt);
    }
    if(bornes.length>0) select.selectedIndex=bornes.length; // dernier mois par d\u00e9faut
  }

  function exporterImage(){
    var modal=document.getElementById("exportModal");
    var content=document.getElementById("exportContent");
    if(!modal||!content) return;
    modal.style.display="block";
    document.getElementById("exportResult").innerHTML="";
    // Lancer la g\u00e9n\u00e9ration automatiquement
    setTimeout(function(){_genererExport();}, 300);
  }

  function getMoisExportNom(){
    var select=document.getElementById("exportMoisSelect");
    if(!select) return "planning";
    var idx=parseInt(select.value);
    if(idx<0) return "planning_tous";
    var bornes=detecterBornesMois(donneesGenerales);
    if(idx>=0&&idx<bornes.length){
      var r=donneesGenerales[bornes[idx].debut];
      var moisAbr=["Jan","Fev","Mar","Avr","Mai","Juin","Juil","Aout","Sep","Oct","Nov","Dec"];
      return moisAbr[r.date.getMonth()]+"_"+r.date.getFullYear();
    }
    return "planning";
  }

  function _genererExport(){
    var result=document.getElementById("exportResult");
    result.innerHTML="<p style='color:var(--gray)'>G\u00e9n\u00e9ration...</p>";

    setTimeout(function(){
      try{
        // Capturer le wrapper interne (tableInner)
        var inner=document.getElementById("tableInner");
        if(!inner||inner.children.length===0){
          result.innerHTML="<p style='color:var(--gray)'>G\u00e9n\u00e9rez d'abord un planning.</p>";
          return;
        }

        // Cr\u00e9er un conteneur temporaire
        var conteneur=document.createElement("div");
        conteneur.style.cssText="position:absolute;left:-9999px;top:0;background:#fff;padding:16px;font-family:-apple-system,BlinkMacSystemFont,sans-serif";
        document.body.appendChild(conteneur);

        // Titre
        var titre=document.createElement("div");
        titre.style.cssText="font-size:20px;font-weight:700;text-align:center;padding:8px 0 12px;color:#1e293b";
        titre.textContent=document.getElementById("titrePrincipal").value||"Planning des d\u00e9parts";
        conteneur.appendChild(titre);

        // Cloner les tableaux
        var idxMois=parseInt(document.getElementById("exportMoisSelect").value);
        var tables=inner.querySelectorAll(".mois-tableau");
        for(var ti=0;ti<tables.length;ti++){
          // Filtrer par mois si n\u00e9cessaire
          if(idxMois>=0 && ti!==idxMois) continue;
          var clone=tables[ti].cloneNode(true);
          // Enlever les position:sticky
          var allTh=clone.querySelectorAll("th");
          for(var i=0;i<allTh.length;i++){
            allTh[i].style.position="static";
          }
          var allTd=clone.querySelectorAll("td:first-child");
          for(var i=0;i<allTd.length;i++){
            allTd[i].style.position="static";
          }
          // Copier les valeurs des inputs dans les cellules
          var inputs=clone.querySelectorAll("input");
          inputs.forEach(function(inp){
            var td=inp.parentElement;
            td.textContent=inp.value;
          });
          // Supprimer les inputs
          var allInputs=clone.querySelectorAll("input");
          allInputs.forEach(function(inp){inp.remove();});
          conteneur.appendChild(clone);
        }

        html2canvas(conteneur, {
          scale: 3,
          backgroundColor: "#ffffff",
          logging: false,
          useCORS: true
        }).then(function(canvas){

          var dataUrl=canvas.toDataURL("image/png");

          //           // Capturer les 3 types de retours/d\u00e9parts
          var htmlRetours="";
          var aujourdhui=new Date();
          var dkAujourdhui=aujourdhui.getFullYear()+"-"+String(aujourdhui.getMonth()+1).padStart(2,"0")+"-"+String(aujourdhui.getDate()).padStart(2,"0");
          var joursSemA=["Di","Lu","Ma","Me","Je","Ve","Sa"];
          var prenoms=lirePrenoms();
          var typesInfos=[{type:"D", label:"Retour (D)"},{type:"Nd,N", label:"D\u00e9part (Nd/N)"},{type:"A\u00b2,A", label:"D\u00e9part (A\u00b2/A)"}];

          if(prenoms.length>0){

            var retDiv=document.createElement("div");
            retDiv.style.cssText="position:absolute;left:-9999px;top:0;background:#fff;padding:6px;font-family:-apple-system,BlinkMacSystemFont,sans-serif";
            document.body.appendChild(retDiv);

            var flexContainer=document.createElement("div");
            flexContainer.style.cssText="display:flex;flex-direction:row;gap:12px;align-items:flex-start";
            retDiv.appendChild(flexContainer);

            typesInfos.forEach(function(ti){
              var compteursType=compteurs5em[ti.type]||{};

              var typeTitre=document.createElement("div");
              typeTitre.style.cssText="font-size:9px;font-weight:700;text-align:center;padding:2px 0;color:#1e293b;margin-top:4px";
              typeTitre.textContent=ti.label;
              var typeCol=document.createElement("div");
              typeCol.style.cssText="display:flex;flex-direction:column;align-items:center";
              typeCol.appendChild(typeTitre);

              var typeTable=document.createElement("table");
              typeTable.style.cssText="border-collapse:collapse;font-size:7px;width:auto;margin-bottom:2px";

              prenoms.forEach(function(p){
                var compteur=compteursType[p]||0;
                var tr=document.createElement("tr");
                var tdNom=document.createElement("td");
                tdNom.style.cssText="padding:1px 3px;border:1px solid #e5e7eb;font-weight:600";
                tdNom.textContent=p;
                tr.appendChild(tdNom);
                var tdComp=document.createElement("td");
                tdComp.style.cssText="padding:1px 3px;border:1px solid #e5e7eb;text-align:center";
                tdComp.textContent=compteur;
                tr.appendChild(tdComp);
                typeTable.appendChild(tr);
              });

              typeCol.appendChild(typeTable);
              flexContainer.appendChild(typeCol);
            });

            var rectTemp=retDiv.getBoundingClientRect();
            var hauteurNaturelle=rectTemp.height;
            var hauteurPlanning=canvas.height;
            var echelleCapture=1;
            if(hauteurNaturelle>0&&hauteurPlanning>0){
              echelleCapture=hauteurPlanning/hauteurNaturelle;
              if(echelleCapture<1) echelleCapture=1;
            }
            html2canvas(retDiv, {scale:3,backgroundColor:"#ffffff",logging:false}).then(function(retCanvas){
              document.body.removeChild(retDiv);
              var retDataUrl=retCanvas.toDataURL("image/png");
              result.innerHTML="<div style='display:flex;flex-direction:column;gap:12px'>"+
                "<img src='"+dataUrl+"' style='max-width:100%;max-height:50vh;border:1px solid var(--gray-light);border-radius:var(--radius)'>"+
                "<img src='"+retDataUrl+"' style='max-width:100%;max-height:50vh;border:1px solid var(--gray-light);border-radius:var(--radius)'>"+
                "<p style='color:var(--gray);font-size:12px;margin:0'>Appuyez longuement sur l'image pour l'enregistrer ou la partager.</p>"+
                "</div>";
            }).catch(function(e){
              document.body.removeChild(retDiv);
              result.innerHTML="<div style='display:flex;flex-direction:column;gap:12px'>"+
                "<img src='"+dataUrl+"' style='max-width:100%;max-height:50vh;border:1px solid var(--gray-light);border-radius:var(--radius)'>"+
                "<p style='color:var(--gray);font-size:12px;margin:0'>Appuyez longuement sur l'image pour l'enregistrer ou la partager.</p>"+
                "</div>";
            });
          }else{
            result.innerHTML="<div style='display:flex;flex-direction:column;gap:12px'>"+
              "<img src='"+dataUrl+"' style='max-width:100%;max-height:50vh;border:1px solid var(--gray-light);border-radius:var(--radius)'>"+
              "<p style='color:var(--gray);font-size:12px;margin:0'>Appuyez longuement sur l'image pour l'enregistrer ou la partager.</p>"+
              "</div>";
          }
        }).catch(function(e){
          result.innerHTML="<p style='color:var(--danger)'>Erreur: "+escapeHtml(e.message)+"</p>";
        });
      }catch(e){
        result.innerHTML="<p style='color:var(--danger)'>Erreur: "+escapeHtml(e.message)+"</p>";
      }
    }, 100);
  }

  function ouvrirAbsences(prenom, idxMois){
    var modal=document.getElementById("retourDoubleModal");
    var content=document.getElementById("retourDoubleContent");
    if(!modal||!content) return;
    modal.style.display="block";
    document.getElementById("retourDoubleModal").querySelector("h2").textContent="Absences de "+prenom;

    // D\u00e9terminer les bornes du mois
    var bornes=detecterBornesMois(donneesGenerales);
    var debut=bornes[idxMois].debut;
    var fin=bornes[idxMois].fin;

    var html="<p style='color:var(--gray);margin-bottom:clamp(8px,1vw,12px)'>Cochez les jours o\u00f9 "+escapeHtml(prenom)+" est absent :</p>";
    html+="<div id='absenceListe' style='max-height:50vh;overflow-y:auto'>";

    var moisAbr=["Jan","F\u00e9v","Mar","Avr","Mai","Juin","Juil","Ao\u00fbt","Sep","Oct","Nov","D\u00e9c"];
    var joursSem=["Di","Lu","Ma","Me","Je","Ve","Sa"];

    var moisCourant=-1;
    for(var i=debut;i<=fin;i++){
      var r=donneesGenerales[i];
      var dk=r.date.getFullYear()+"-"+String(r.date.getMonth()+1).padStart(2,"0")+"-"+String(r.date.getDate()).padStart(2,"0");
      var m=r.date.getMonth();
      var svc=modifsServices[dk]||r.service;

      if(m!==moisCourant){
        if(moisCourant!==-1) html+="</div>";
        moisCourant=m;
        html+="<div style='font-weight:600;font-size:clamp(12px,1.6vw,14px);margin:8px 0 4px;color:var(--gray-dark)'>"+moisAbr[m]+" "+r.date.getFullYear()+"</div>";
        html+="<div style='display:flex;flex-wrap:wrap;gap:clamp(2px,.3vw,6px)'>";
      }

      var coche=absences[prenom]&&absences[prenom][dk]?true:false;
      html+="<label style='display:flex;align-items:center;gap:2px;padding:clamp(2px,.3vw,4px) clamp(4px,.6vw,8px);background:var(--bg);border-radius:var(--radius);font-size:clamp(11px,1.4vw,13px);cursor:pointer'>";
      html+="<input type='checkbox' class='abs-cb' data-dk='"+dk+"' "+(coche?"checked":"")+">";
      html+=joursSem[r.date.getDay()]+" "+String(r.date.getDate()).padStart(2,"0")+" ("+escapeHtml(svc)+")";
      html+="</label>";
    }
    html+="</div></div>";
    html+="<div style='margin-top:clamp(8px,1vw,12px)'><button type='button' id='btnAbsencesEnregistrer' style='padding:clamp(6px,1vw,10px) clamp(12px,2vw,20px);background:var(--primary);color:#fff;border:none;border-radius:var(--radius);cursor:pointer;font-size:clamp(12px,1.6vw,14px);width:100%'>Enregistrer les absences</button></div>";

    content.innerHTML=html;

    document.getElementById("btnAbsencesEnregistrer").addEventListener("click",function(){
      if(!absences[prenom]) absences[prenom]={};
      var nbCoches=0;
      content.querySelectorAll(".abs-cb").forEach(function(cb){
        if(cb.checked){
          absences[prenom][cb.dataset.dk]=true;
          nbCoches++;
        }else{
          delete absences[prenom][cb.dataset.dk];
        }
      });
      // Nettoyer si aucune absence
      if(Object.keys(absences[prenom]).length===0) delete absences[prenom];
      sauverStockage();
      // Recharger l'affichage
      var p=lirePrenoms();
      afficherTableau(p,donneesGenerales,lireCycle());
      afficherStatistiques(p,donneesGenerales,lireCycle());
      modal.style.display="none";
      document.getElementById("retourDoubleModal").querySelector("h2").textContent="Retours/D\u00e9parts";
    });
  }

  function ouvrirRetourDouble(){
    var modal=document.getElementById("retourDoubleModal");
    var content=document.getElementById("retourDoubleContent");
    if(!modal) return;
    modal.style.display="block";
    document.getElementById("retourDoubleModal").querySelector("h2").textContent="Retours/Départs";

    // Restaurer le contenu original
    content.innerHTML='<p style="color:var(--gray);margin-bottom:clamp(8px,1vw,12px)">S\u00e9lectionnez un service et marquez les personnes.</p>'+
      '<div style="display:flex;gap:clamp(6px,1vw,12px);margin-bottom:clamp(8px,1vw,12px);flex-wrap:wrap">'+
      '<div style="flex:1;min-width:100px">'+
      '<label style="display:block;font-weight:600;font-size:clamp(11px,1.4vw,13px);margin-bottom:2px">Service</label>'+
      '<select id="retourTypeSelect" style="width:100%;padding:clamp(4px,.6vw,8px);border:1px solid var(--gray-light);border-radius:clamp(4px,.6vw,8px);font-family:inherit;font-size:clamp(12px,1.6vw,14px)">'+
      '<option value="D">Retour (D)</option>'+
      '<option value="Nd,N">D\u00e9part (Nd/N)</option>'+
      '<option value="A\u00b2,A">D\u00e9part (A\u00b2/A)</option>'+
      '</select></div>'+
      '<div style="flex:1;min-width:100px">'+
      '<label style="display:block;font-weight:600;font-size:clamp(11px,1.4vw,13px);margin-bottom:2px">Date</label>'+
      '<select id="retourDateSelect" style="width:100%;padding:clamp(4px,.6vw,8px);border:1px solid var(--gray-light);border-radius:clamp(4px,.6vw,8px);font-family:inherit;font-size:clamp(12px,1.6vw,14px)"></select>'+
      '</div></div>'+
      '<div id="retourDoubleListe" style="margin-top:clamp(8px,1vw,12px)"></div>';

    var select=document.getElementById("retourTypeSelect");
    var dateSelect=document.getElementById("retourDateSelect");

    // D\u00e9tecter le service correspondant \u00e0 aujourd'hui
    var aujourdhui=new Date();
    var aujourdhuiKey=aujourdhui.getFullYear()+"-"+String(aujourdhui.getMonth()+1).padStart(2,"0")+"-"+String(aujourdhui.getDate()).padStart(2,"0");
    var typePreselect="D";
    for(var i=0;i<donneesGenerales.length;i++){
      var dk=donneesGenerales[i].date.getFullYear()+"-"+String(donneesGenerales[i].date.getMonth()+1).padStart(2,"0")+"-"+String(donneesGenerales[i].date.getDate()).padStart(2,"0");
      if(dk===aujourdhuiKey){
        var svc=modifsServices[dk]||donneesGenerales[i].service;
        if(svc==="D") typePreselect="D";
        else if(svc==="Nd"||svc==="N") typePreselect="Nd,N";
        else if(svc==="A\u00b2"||svc==="A") typePreselect="A\u00b2,A";
        else{
          typePreselect=trouverDernierServiceAvant(aujourdhuiKey, i);
        }
        break;
      }
    }
    if(i===donneesGenerales.length||dk!==aujourdhuiKey){
      typePreselect=trouverDernierServiceAvant(aujourdhuiKey, donneesGenerales.length-1);
    }

    // Ajouter les \\u00e9couteurs d'\\u00e9v\\u00e9nements AVANT de remplir
    if(select){
      select.addEventListener("change",function(){
        remplirDatesRetour(this.value);
        chargerRetour5em();
      });
    }
    if(dateSelect){
      dateSelect.addEventListener("change",function(){
        chargerRetour5em();
      });
    }

    // Bouton RAZ compteurs
    var btnRaz=document.getElementById("btnRazCompteurs");
    // \u00c9couteur d\u00e9plac\u00e9 dans le bloc d'initialisation

    if(select) select.value=typePreselect;
    if(dateSelect) dateSelect.innerHTML="";
    remplirDatesRetour(typePreselect);
    chargerRetour5em();
  }

  function trouverDernierServiceAvant(dateKey, idxDepart){
    for(var i=idxDepart;i>=0;i--){
      var dk=donneesGenerales[i].date.getFullYear()+"-"+String(donneesGenerales[i].date.getMonth()+1).padStart(2,"0")+"-"+String(donneesGenerales[i].date.getDate()).padStart(2,"0");
      var svc=modifsServices[dk]||donneesGenerales[i].service;
      if(svc==="D") return "D";
      if(svc==="Nd"||svc==="N") return "Nd,N";
      if(svc==="A\u00b2"||svc==="A") return "A\u00b2,A";
    }
    return "D";
  }

  function remplirDatesRetour(type){
    var dateSelect=document.getElementById("retourDateSelect");
    if(!dateSelect) return;
    dateSelect.innerHTML="";

    // D\u00e9terminer les services correspondant au type
    var servicesCibles=[];
    if(type==="D") servicesCibles=["D"];
    else if(type==="Nd,N") servicesCibles=["Nd","N"];
    else if(type==="A\u00b2,A") servicesCibles=["A\u00b2","A"];

    var aujourdhui=new Date();
    var aujourdhuiKey=aujourdhui.getFullYear()+"-"+String(aujourdhui.getMonth()+1).padStart(2,"0")+"-"+String(aujourdhui.getDate()).padStart(2,"0");
    var joursSem=["Di","Lu","Ma","Me","Je","Ve","Sa"];

    // Collecter les dates correspondant aux services
    var datesTrouvees=[];
    for(var i=0;i<donneesGenerales.length;i++){
      var dk=donneesGenerales[i].date.getFullYear()+"-"+String(donneesGenerales[i].date.getMonth()+1).padStart(2,"0")+"-"+String(donneesGenerales[i].date.getDate()).padStart(2,"0");
      var svc=modifsServices[dk]||donneesGenerales[i].service;
      if(servicesCibles.indexOf(svc)!==-1 && dk<=aujourdhuiKey){
        datesTrouvees.push({dk:dk, date:donneesGenerales[i].date});
      }
    }

    // Trier par date d\u00e9croissante
    datesTrouvees.sort(function(a,b){return b.date-a.date;});

    // Ajouter au select
    datesTrouvees.forEach(function(item){
      var opt=document.createElement("option");
      opt.value=item.dk;
      opt.textContent=joursSem[item.date.getDay()]+" "+String(item.date.getDate()).padStart(2,"0")+"/"+String(item.date.getMonth()+1).padStart(2,"0")+"/"+item.date.getFullYear();
      dateSelect.appendChild(opt);
    });

    // Si la date d'aujourd'hui est dans la liste, la s\u00e9lectionner
    for(var i=0;i<dateSelect.options.length;i++){
      if(dateSelect.options[i].value===aujourdhuiKey){
        dateSelect.selectedIndex=i;
        break;
      }
    }
  }

  function chargerRetour5em(){
    var type=document.getElementById("retourTypeSelect").value;
    var dateKey=document.getElementById("retourDateSelect").value;
    var container=document.getElementById("retourDoubleListe");
    if(!container||!dateKey) return;

    var prenoms=lirePrenoms();
    if(!retours5em[type]) retours5em[type]=emptyMap();
    if(!compteurs5em[type]) compteurs5em[type]=emptyMap();

    var nomsCoches=retours5em[type][dateKey]||[];
    var compteurs=calculerCompteursALaDate(type, dateKey);

    var html="<table style='width:100%;border-collapse:collapse;font-size:clamp(11px,1.4vw,13px)'>";
    html+="<thead><tr><th style='text-align:left;padding:4px;border-bottom:1px solid var(--gray-light)'>Nom</th><th style='text-align:center;padding:4px;border-bottom:1px solid var(--gray-light)'>Retour</th><th style='text-align:center;padding:4px;border-bottom:1px solid var(--gray-light)'>Total</th></tr></thead><tbody>";

    prenoms.forEach(function(p){
      var coche=nomsCoches.indexOf(p)!==-1;
      var compteur=compteurs[p]||0;

      html+="<tr>";
      html+="<td style='padding:4px;border-bottom:1px solid var(--gray-light)'>"+escapeHtml(p)+"</td>";
      html+="<td style='text-align:center;padding:4px;border-bottom:1px solid var(--gray-light)'><input type='checkbox' class='retour-cb' data-prenom='"+escapeHtml(p)+"' "+(coche?"checked":"")+"></td>";
      html+="<td style='text-align:center;padding:4px;border-bottom:1px solid var(--gray-light);font-weight:600'>"+compteur+"</td>";
      html+="</tr>";
    });

    html+="</tbody></table>";
    html+="<div style='margin-top:clamp(8px,1vw,12px)'></div>";

    container.innerHTML=html;

    // Gestion des clics sur les cases \u00e0 cocher
    container.querySelectorAll(".retour-cb").forEach(function(cb){
      cb.addEventListener("change",function(){
        var prenom=this.dataset.prenom;
        var dateKey=document.getElementById("retourDateSelect").value;
        if(!compteurs5em[type]) compteurs5em[type]=emptyMap();
        if(!retours5em[type]) retours5em[type]=emptyMap();
        if(!retours5em[type][dateKey]) retours5em[type][dateKey]=[];
        if(this.checked){
          compteurs5em[type][prenom]=(compteurs5em[type][prenom]||0)+1;
          if(retours5em[type][dateKey].indexOf(prenom)===-1) retours5em[type][dateKey].push(prenom);
        }else{
          compteurs5em[type][prenom]=Math.max(0,(compteurs5em[type][prenom]||0)-1);
          var idx=retours5em[type][dateKey].indexOf(prenom);
          if(idx!==-1) retours5em[type][dateKey].splice(idx,1);
        }
        if(retours5em[type][dateKey].length===0) delete retours5em[type][dateKey];
        // Mettre \u00e0 jour l'affichage du compteur
        var tdTotal=this.parentElement.parentElement.querySelector("td:last-child");
        if(tdTotal) tdTotal.textContent=compteurs5em[type][prenom]||0;
        sauverStockage();
      });
    });

    // Bouton r\\u00e9\\u00e9quilibrer

  }

  function calculerCompteursALaDate(type, dateKey){
    var prenoms=lirePrenoms();
    var compteurs=emptyMap();
    prenoms.forEach(function(p){compteurs[p]=0;});

    if(!retours5em[type]) return compteurs;

    var datesTriees=Object.keys(retours5em[type]).sort();
    for(var i=0;i<datesTriees.length;i++){
      var dk=datesTriees[i];
      if(dk>dateKey) break;
      var noms=retours5em[type][dk];
      if(!noms||noms.length===0) continue;

      noms.forEach(function(p){
        if(p in compteurs) compteurs[p]++;
      });
    }

    return compteurs;
  }

  function creerTableauMois(b, prenoms, donnees, cycle, bornes){
    var inner=document.getElementById("tableInner");
    var debut=bornes[b].debut;
    var fin=bornes[b].fin;
    var donneesMois=donnees.slice(debut,fin+1);
    var prenomsMois=(b<equipesMois.length&&equipesMois[b]&&equipesMois[b].length>0)?equipesMois[b].slice():prenoms.slice();

    var moisAbr=["Jan","Fév","Mar","Avr","Mai","Juin","Juil","Août","Sep","Oct","Nov","Déc"];
    var joursSem=["Di","Lu","Ma","Me","Je","Ve","Sa"];

    var table=document.createElement("table");
    table.className="mois-tableau";

    var thead=document.createElement("thead");
    // Ligne du mois : une cellule tous les 6 jours
    var ligneMois=document.createElement("tr");
    var thMoisVide=document.createElement("th");
    thMoisVide.style.background="var(--gray-dark)";
    thMoisVide.style.padding="0";
    ligneMois.appendChild(thMoisVide);
    var moisAnnee=moisAbr[donneesMois[0].date.getMonth()]+" "+donneesMois[0].date.getFullYear();
    for(var i=0;i<donneesMois.length;i+=6){
      var reste=Math.min(6, donneesMois.length-i);
      var thMoisLabel=document.createElement("th");
      thMoisLabel.colSpan=reste;
      thMoisLabel.innerHTML=reste>=6?moisAnnee:"&nbsp;";
      // Ajouter le label G\u00e9n\u00e9rique/Custom sur la premi\u00e8re colonne du mois
      if(reste>=6){
        var premiereLigne=donneesMois[0];
        var formuleMois=premiereLigne.formule||lireAlgo();
        var autoFormule=genererFormuleAuto();
        var estGenerique=(formuleMois===autoFormule||formuleMois==="");
        var labelMois=document.createElement("small");
        labelMois.style.cssText="display:inline;font-size:clamp(7px,1vw,9px);font-weight:400;margin-left:clamp(4px,.6vw,8px);opacity:0.8";
        labelMois.textContent=estGenerique?"G\u00e9n\u00e9rique":"Custom";
        labelMois.style.color=estGenerique?"var(--gray)":"var(--danger)";
        thMoisLabel.appendChild(labelMois);
      }
      thMoisLabel.style.cssText="background:var(--gray-dark);color:#fff;font-size:clamp(9px,1.4vw,13px);font-weight:600;text-align:center;padding:clamp(1px,.2vw,4px)";
      ligneMois.appendChild(thMoisLabel);
    }
    thead.appendChild(ligneMois);

    // Ligne des jours
    var ligneDate=document.createElement("tr");
    var thNom=document.createElement("th");
    thNom.textContent="";
    thNom.style.cssText="text-align:left;font-size:clamp(8px,1.2vw,11px)";
    ligneDate.appendChild(thNom);
    donneesMois.forEach(function(row){
      var th=document.createElement("th");
      var d=row.date;
      var sm=document.createElement("small");
      sm.style.fontSize="clamp(7px,1vw,10px)";
      sm.style.display="block";
      sm.textContent=joursSem[d.getDay()]+" "+String(d.getDate()).padStart(2,"0");
      th.appendChild(sm);
      ligneDate.appendChild(th);
    });
    thead.appendChild(ligneDate);

    var ligneService=document.createElement("tr");
    var thVide=document.createElement("th");
    thVide.textContent="";
    thVide.style.background="var(--gray-dark)";
    ligneService.appendChild(thVide);
    donneesMois.forEach(function(row){
      var th=document.createElement("th");
      th.style.cssText="padding:0;font-size:clamp(8px,1.2vw,11px);vertical-align:middle";
      var dk=row.date.getFullYear()+"-"+String(row.date.getMonth()+1).padStart(2,"0")+"-"+String(row.date.getDate()).padStart(2,"0");
      var inpSvc=document.createElement("input");
      inpSvc.type="text";
      inpSvc.value=modifsServices[dk]||row.service;
      inpSvc.style.cssText="max-width:100%;border:none;background:transparent;text-align:center;font-family:inherit;font-size:var(--cell-font);font-weight:600;color:#fff;padding:clamp(1px,.2vw,3px);outline:none;width:clamp(28px,5vw,42px)";
      inpSvc.dataset.dateKey=dk;
      inpSvc.dataset.ancien=inpSvc.value;
      inpSvc.addEventListener("input",function(){
        var dk=this.dataset.dateKey;
        var nv=this.value.trim();
        var ancien=this.dataset.ancien;
        if(nv && nv!==ancien){
          modifsServices[dk]=nv;
          // Mettre \u00e0 jour aussi donneesGenerales pour le service
          for(var i=0;i<donneesGenerales.length;i++){
            var dk2=donneesGenerales[i].date.getFullYear()+"-"+String(donneesGenerales[i].date.getMonth()+1).padStart(2,"0")+"-"+String(donneesGenerales[i].date.getDate()).padStart(2,"0");
            if(dk2===dk){
              donneesGenerales[i].service=nv;
              break;
            }
          }
          this.dataset.ancien=nv;
          // Mettre \u00e0 jour le cycle si le service correspond
          var idxCycle=cycleActuel.indexOf(ancien);
          if(idxCycle!==-1) cycleActuel[idxCycle]=nv;
          sauverStockage();
        }else if(!nv){
          // Si vide, restaurer l'ancien
          this.value=ancien;
        }
      });
      th.appendChild(inpSvc);
      ligneService.appendChild(th);
    });
    thead.appendChild(ligneService);
    table.appendChild(thead);

    var tbody=document.createElement("tbody");
    prenomsMois.forEach(function(prenom){
      var tr=document.createElement("tr");
      var tdN=document.createElement("td");
      tdN.style.cssText="position:sticky;left:0;z-index:2;background:var(--card);font-weight:600;text-align:left;padding-left:clamp(4px,.6vw,8px);min-width:clamp(80px,14vw,140px);max-width:clamp(80px,14vw,140px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:2px 0 4px rgba(0,0,0,.05)";
      // Bouton d'absence
      var btnAbs=document.createElement("button");
      btnAbs.textContent="\u270F";
      btnAbs.title="G\u00e9rer les absences de "+prenom;
      btnAbs.style.cssText="background:none;border:none;cursor:pointer;font-size:clamp(10px,1.4vw,13px);padding:0 2px;margin-right:4px;color:var(--primary);vertical-align:middle";
      btnAbs.dataset.prenom=prenom;
      btnAbs.dataset.idxMois=b;
      btnAbs.addEventListener("click",function(){
        ouvrirAbsences(this.dataset.prenom, parseInt(this.dataset.idxMois));
      });
      tdN.appendChild(btnAbs);
      tdN.appendChild(document.createTextNode(prenom));
      tr.appendChild(tdN);
      donneesMois.forEach(function(row){
        var td=document.createElement("td");
        var svc=row.service;
        var jourSem=row.date.getDay();
        var estWeekend=(jourSem===0||jourSem===6);
        var dk=row.date.getFullYear()+"-"+String(row.date.getMonth()+1).padStart(2,"0")+"-"+String(row.date.getDate()).padStart(2,"0");
        var estConvModifie=false;
        if(modifsServices[dk]){
          svc=modifsServices[dk];
          estConvModifie=true;
        }
        var estOff=(svc==="off");
        var estAbsent=absences[prenom]&&absences[prenom][dk]?true:false;
        var badgeInitial="";
        if(!estOff){
          badgeInitial=calculerBadge(prenom,row.seqService,dk);
          if(badgeInitial==="") badgeInitial="";
        }
        var modifStockee=false;
        if(badgesParPersonne[prenom] && badgesParPersonne[prenom].modifs && badgesParPersonne[prenom].modifs[dk]!==undefined){
          badgeInitial=badgesParPersonne[prenom].modifs[dk];
          modifStockee=true;
        }
        if(estAbsent){
          td.className="off off-weekend";
          td.style.background="#e8e8e8";
        }else if(estOff){
          td.className=estWeekend?"off off-weekend":"off";
        }else if(estConvModifie){
          td.className=estWeekend?"off off-weekend edited":"off edited";
        }else{
          td.className=estWeekend?"badge badge-weekend":"badge";
        }
        var inp=document.createElement("input");
        inp.type="text";
        if(estAbsent){
          inp.value="Abs";
          inp.style.color="var(--gray)";
          inp.style.fontStyle="italic";
          inp.disabled=true;
        }else if(estConvModifie){
          inp.value=svc;
          inp.style.fontWeight="600";
          inp.style.color="var(--text)";
        }else if(estOff){
          inp.value="";
          inp.placeholder="off";
          inp.style.color="var(--gray)";
        }else{
          inp.inputMode="numeric";
          inp.pattern="[0-9]*";
          inp.value=badgeInitial!==""?badgeInitial:"";
        }
        inp.dataset.original=inp.value;
        inp.dataset.prenom=prenom;
        inp.dataset.dateKey=dk;
        inp.dataset.estOff=estOff?"true":"false";
        inp.autocomplete="off";
        if(estConvModifie && badgeInitial!==""){
          td.classList.add("edited");
        }
        if(modifStockee && badgeInitial!==""){
          td.classList.add("edited");
        }
        inp.addEventListener("click",function(e){
          this.select();
        });
        inp.addEventListener("input",function(){
          var nv=this.value;
          var orig=this.dataset.original;
          if(nv!==orig){
            this.parentElement.classList.add("edited");
            if(!badgesParPersonne[this.dataset.prenom]) badgesParPersonne[this.dataset.prenom]={depart:0,modifs:{}};
            if(!badgesParPersonne[this.dataset.prenom].modifs) badgesParPersonne[this.dataset.prenom].modifs={};
            badgesParPersonne[this.dataset.prenom].modifs[this.dataset.dateKey]=nv!==""?nv:"";
          }else{
            this.parentElement.classList.remove("edited");
            if(badgesParPersonne[this.dataset.prenom]&&badgesParPersonne[this.dataset.prenom].modifs){
              delete badgesParPersonne[this.dataset.prenom].modifs[this.dataset.dateKey];
            }
          }
          sauverStockage();
          // Fermer les stats si ouvertes pour forcer le rafraichissement
          var statsContainer=document.getElementById("statsContainer");
          if(statsContainer&&statsContainer.style.display!=="none"){
            statsContainer.style.display="none";
            document.getElementById("statsToggleIcon").textContent="\u25b6";
          }
        });
        inp.addEventListener("dblclick",function(){
          if(this.dataset.estOff==="true"){
            var nouveauService=prompt("Nom du service de convention :","conv");
            if(nouveauService&&nouveauService.trim()){
              modifsServices[this.dataset.dateKey]=nouveauService.trim();
              sauverStockage();
              afficherTableau(lirePrenoms(),donneesGenerales,lireCycle());
              afficherStatistiques(lirePrenoms(),donneesGenerales,lireCycle());
            }
          }
        });
        td.appendChild(inp);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    inner.appendChild(table);
  }

  function afficherTableau(prenoms,donnees,cycle){
    var inner=document.getElementById("tableInner");
    inner.innerHTML="";
    if(!donnees||donnees.length===0) return;
    var bornes=detecterBornesMois(donnees);
    for(var b=0;b<bornes.length;b++){
      creerTableauMois(b, prenoms, donnees, cycle, bornes);
    }
  }

function regenererDepuisMois(idxMois){
    var prenoms=lirePrenoms();
    var cycle=lireCycle();
    cycleActuel=cycle;
    if(!equipesMois[idxMois]||equipesMois[idxMois].length===0) return;

    // Recalculer les donn\u00e9es \u00e0 partir du mois idxMois
    var bornes=[];
    var mActuel=donneesGenerales[0].date.getMonth();
    var mDebut=0;
    for(var i=0;i<donneesGenerales.length;i++){
      var mm=donneesGenerales[i].date.getMonth();
      if(mm!==mActuel){
        bornes.push({debut:mDebut,fin:i-1,mois:donneesGenerales[mDebut].date.getMonth()});
        mActuel=mm;
        mDebut=i;
      }
    }
    bornes.push({debut:mDebut,fin:donneesGenerales.length-1,mois:donneesGenerales[mDebut].date.getMonth()});

    var cptService=0;
    for(var i=0;i<bornes[idxMois].debut;i++){
      if(donneesGenerales[i].service!=="off") cptService++;
    }

    var dateDebutMois=donneesGenerales[bornes[idxMois].debut].date;
    var debutStr=dateDebutMois.getFullYear()+"-"+String(dateDebutMois.getMonth()+1).padStart(2,"0")+"-"+String(dateDebutMois.getDate()).padStart(2,"0");
    var indexServiceDepart=0;
    if(bornes[idxMois].debut>0){
      indexServiceDepart=(donneesGenerales[bornes[idxMois].debut-1].indexService+1)%cycle.length;
    }

    var nouvellesDonnees=genererDonneesMois(debutStr,indexServiceDepart,cycle,cptService,lireAlgo());
    var avant=donneesGenerales.slice(0,bornes[idxMois].debut);
    donneesGenerales=avant.concat(nouvellesDonnees);

    // Propager aux mois suivants si pas de liste personnalis\u00e9e
    var nouveauPrenoms=equipesMois[idxMois];
    for(var b=idxMois+1;b<equipesMois.length;b++){
      if(!equipesMois[b]||equipesMois[b].length===0||equipesMois[b][0]==="Nouveau"){
        equipesMois[b]=nouveauPrenoms.slice();
      }
    }

    afficherTableau(prenoms,donneesGenerales,cycle);
    afficherStatistiques(prenoms,donneesGenerales,cycle);
    sauverStockage();
  }

  function ajouterMoisSuivant(){
    var prenoms=lirePrenoms();
    if(prenoms.length<1) return;
    var derniereDonnee=donneesGenerales.length>0?donneesGenerales[donneesGenerales.length-1]:null;
    if(!derniereDonnee) return;
    var dDernier=derniereDonnee.date;
    var lendemain=new Date(dDernier.getFullYear(),dDernier.getMonth(),dDernier.getDate()+1);
    var debutStr=lendemain.getFullYear()+"-"+String(lendemain.getMonth()+1).padStart(2,"0")+"-"+String(lendemain.getDate()).padStart(2,"0");
    var prochainIdxService=(derniereDonnee.indexService+1) % cycleActuel.length;
    var cycle=lireCycle();
    cycleActuel=cycle;
    // Compter le nombre de jours de service d\u00e9j\u00e0 g\u00e9n\u00e9r\u00e9s
    var cptService=0;
    for(var i=0;i<donneesGenerales.length;i++){
      if(donneesGenerales[i].service!=="off") cptService++;
    }
    var nouveau=genererDonneesMois(debutStr,prochainIdxService,cycle,cptService,lireAlgo());
    donneesGenerales=donneesGenerales.concat(nouveau);
    plageCourante={debut:plageCourante?plageCourante.debut:debutStr,fin:dateKey(new Date(lendemain.getFullYear(),lendemain.getMonth()+1,0))};
    // Utiliser les pr\u00e9noms du textarea pour ce nouveau mois
    equipesMois.push(prenoms.slice());
    var bornes=detecterBornesMois(donneesGenerales);
    creerTableauMois(bornes.length-1, prenoms, donneesGenerales, cycle, bornes);
    afficherStatistiques(prenoms,donneesGenerales,cycle);
    mettreAJourBoutonMois();
    sauverStockage();
  }

  function initialiserDate(){
    var a=new Date();
    document.getElementById("dateDebut").value=a.getFullYear()+"-"+String(a.getMonth()+1).padStart(2,"0")+"-"+String(a.getDate()).padStart(2,"0");
  }

    function afficherStatistiques(prenoms,donnees,cycle){
    var container=document.getElementById("statsContainer");
    container.innerHTML="";
    var joursSem=["Di","Lu","Ma","Me","Je","Ve","Sa"];

    // Collecter les services (hors off)
    var services=[];
    cycle.forEach(function(s){
      if(s!=="off" && services.indexOf(s)===-1) services.push(s);
    });

    var nbP=prenoms.length;
    // Les mois déjà générés peuvent avoir une équipe plus grande que celle saisie.
    // Garder les lignes de tous leurs badges pour éviter de bloquer les statistiques
    // et la restauration du planning quand l'équipe diminue.
    equipesMois.forEach(function(equipe){
      if(equipe && equipe.length>nbP) nbP=equipe.length;
    });
    var numeros=[];
    for(var n=1;n<=nbP;n++) numeros.push(n);

    var html="";
    prenoms.forEach(function(prenom){
      html+="<div style='margin-bottom:clamp(12px,1.5vw,20px)'>";
      html+="<div style='font-weight:700;font-size:clamp(13px,2vw,16px);margin-bottom:6px;color:var(--gray-dark)'>"+escapeHtml(prenom)+"</div>";

      // ---- Tableau 1 : Badge x Jour de la semaine ----
      html+="<div style='font-size:clamp(11px,1.5vw,13px);font-weight:600;margin:4px 0 2px;color:var(--gray)'>Par badge et jour de la semaine</div>";
      html+="<table class='stats-table'><thead><tr><th>Badge</th>";
      for(var d=0;d<7;d++) html+="<th>"+joursSem[d]+"</th>";
      html+="<th>Total</th></tr></thead><tbody>";

      const matrices = tallyBadges(donnees,cycle,modifsServices,nbP,
        (row,key)=>calculerBadge(prenom,row.seqService,key),key=>nbPersonnesPourDate(key).nb);
      const matriceBadgeJour = matrices.days;

      for(var n=1;n<=nbP;n++){
        var totalLigne=0;
        for(var d=0;d<7;d++) totalLigne+=matriceBadgeJour[n][d];
        if(totalLigne===0){
          html+="<tr><td class='stats-nom'>N° "+n+"</td>";
          for(var d=0;d<7;d++) html+="<td></td>";
          html+="<td class='stats-total'>0</td></tr>";
        }else{
          html+="<tr><td class='stats-nom'>N° "+n+"</td>";
          for(var d=0;d<7;d++) html+="<td>"+(matriceBadgeJour[n][d]||"")+"</td>";
          html+="<td class='stats-total'>"+totalLigne+"</td></tr>";
        }
      }
      html+="</tbody></table>";

      // ---- Tableau 2 : Badge x Service ----
      html+="<div style='font-size:clamp(11px,1.5vw,13px);font-weight:600;margin:8px 0 2px;color:var(--gray)'>Par badge et service</div>";
      html+="<table class='stats-table'><thead><tr><th>Badge</th>";
      services.forEach(function(svc){html+="<th>"+escapeHtml(svc)+"</th>";});
      html+="<th>Total</th></tr></thead><tbody>";

      const matriceBadgeSvc = matrices.byService;

      for(var n=1;n<=nbP;n++){
        var totalLigne=0;
        services.forEach(function(s){totalLigne+=matriceBadgeSvc[n][s];});
        if(totalLigne===0){
          html+="<tr><td class='stats-nom'>N° "+n+"</td>";
          services.forEach(function(s){html+="<td></td>";});
          html+="<td class='stats-total'>0</td></tr>";
        }else{
          html+="<tr><td class='stats-nom'>N° "+n+"</td>";
          services.forEach(function(s){html+="<td>"+(matriceBadgeSvc[n][s]||"")+"</td>";});
          html+="<td class='stats-total'>"+totalLigne+"</td></tr>";
        }
      }
      html+="</tbody></table></div>";
    });

    container.innerHTML=html;
    document.getElementById("statsCard").style.display="block";
  }

  function restaurer(){
    chargerStockage();
    initCycleEditable();
    if (premierServiceSaisi < cycleActuel.length) document.getElementById("premierService").value = premierServiceSaisi;
    if(donneesGenerales.length>0){
      var prenoms=lirePrenoms();
      afficherTableau(prenoms,donneesGenerales,cycleActuel);
      afficherStatistiques(prenoms,donneesGenerales,cycleActuel);
      document.getElementById("tableauCard").style.display="block";
      document.getElementById("btnGenerer").disabled=true;
      document.getElementById("btnGenerer").style.opacity="0.5";
      document.getElementById("btnGenerer").style.cursor="not-allowed";
      document.getElementById("btnMoisSuivant").style.display="inline-block";
      document.getElementById("btnRetourDouble").style.display="inline-block";
    document.getElementById("btnExporter").style.display="inline-block";
      mettreAJourBoutonMois();
      // D\u00e9sactiver les s\u00e9lecteurs de premier service et date de d\u00e9but
      document.getElementById("premierService").disabled=true;
      document.getElementById("premierService").style.opacity="0.5";
      document.getElementById("premierService").style.cursor="not-allowed";
      document.getElementById("dateDebut").disabled=true;
      document.getElementById("dateDebut").style.opacity="0.5";
      document.getElementById("dateDebut").style.cursor="not-allowed";
    }
  }

  // Pas besoin d'attendre DOMContentLoaded, le script est en bas du body
  initialiserDate();
  restaurer();
  mettreAJourFormuleAlgo();

  document.getElementById("btnGenerer").addEventListener("click",function(){
    if (!formuleValide()) return;
    // R\u00e9initialise la plage mais conserve badgesParPersonne.depart pour la continuit\u00e9
    donneesGenerales=[];
    plageCourante=null;
    genererPlanning();
  });

  document.getElementById("btnMoisSuivant").addEventListener("click",function(){
    if (formuleValide()) ajouterMoisSuivant();
  });

  document.getElementById("btnAnnulerMois").addEventListener("click",function(){
    annulerDernierMois();
  });

  document.getElementById("btnRetourDouble").addEventListener("click",function(){
    ouvrirRetourDouble();
  });
  document.getElementById("btnRetourDoubleFermer").addEventListener("click",function(){
    document.getElementById("retourDoubleModal").style.display="none";
  });
  document.getElementById("btnExporter").addEventListener("click",function(){
    ouvrirExport();
  });
  document.getElementById("btnExportFermer").addEventListener("click",function(){
    document.getElementById("exportModal").style.display="none";
  });
  document.getElementById("btnExportGenerer").addEventListener("click",function(){
    _genererExport();
  });
  // Fermer la modale en cliquant en dehors
  document.getElementById("retourDoubleModal").addEventListener("click",function(e){
    if(e.target===this) this.style.display="none";
  });

  document.getElementById("btnReset").addEventListener("click",function(){
    var msg="⚠️ RÉINITIALISATION COMPLÈTE\n\n";
    msg+="Cette action efface DÉFINITIVEMENT :\n";
    msg+="• Tous les plannings générés\n";
    msg+="• Tous les badges et leurs modifications\n";
    msg+="• Les services convertis (conv)\n";
    msg+="• Les modifications du cycle des services\n";
    msg+="• La liste des prénoms\n\n";
    msg+="Seules les données de ce planning seront supprimées du navigateur.\n";
    msg+="La page sera rechargée avec les valeurs par défaut.";
    if(confirm(msg)){
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(rollbackKey);
      location.reload();
    }
  });

  ["titreTableau","titrePrincipal","premierService","dateDebut"].forEach(id=>{
    document.getElementById(id).addEventListener("change",sauverStockage);
  });
  document.getElementById("prenoms").addEventListener("input",function(){sauverStockage();mettreAJourFormuleAlgo();});

  // Bouton RAZ compteurs (dans l'init, pas dans ouvrirRetourDouble pour \u00e9viter les doublons)
  document.getElementById("btnRazCompteurs").addEventListener("click",function(){
    var type=document.getElementById("retourTypeSelect").value;
    var labelType=type==="D"?"Retour (D)":type==="Nd,N"?"D\u00e9part (Nd/N)":"D\u00e9part (A\u00b2/A)";
    if(confirm("Remettre \u00e0 z\u00e9ro les compteurs de "+labelType+" ?")){
      compteurs5em[type]=emptyMap();
      retours5em[type]=emptyMap();
      var prenoms=lirePrenoms();
      prenoms.forEach(function(p){compteurs5em[type][p]=0;});
      sauverStockage();
      var select=document.getElementById("retourTypeSelect");
      if(select) chargerRetour5em();
    }
  });

  // Toggle zone de saisie des formules (ON = custom, OFF = auto)
  var zoneFormule=document.getElementById("algoBadge").parentElement;
  var toggle=document.getElementById("formuleToggle");
  var track=document.getElementById("formuleToggleTrack");
  var thumb=document.getElementById("formuleToggleThumb");
  var label=document.getElementById("formuleToggleLabel");


  // Initialiser l'\u00e9tat depuis les donn\u00e9es sauvegard\u00e9es
  var customMode=formuleCustomMode||false;
  toggle.checked=customMode;
  appliquerEtatToggle(customMode);

  toggle.addEventListener("change",function(){
    customMode=this.checked;
    appliquerEtatToggle(customMode);
    sauverStockage();
  });

  function appliquerEtatToggle(actif){
    var ta=document.getElementById("algoBadge");
    if(actif){
      zoneFormule.style.display="flex";
      ta.disabled=false;
      ta.style.background="var(--card)";
      ta.style.color="var(--text)";
      ta.style.cursor="text";
      track.style.background="var(--primary)";
      thumb.style.background="#fff";
      thumb.style.left="calc(100% - clamp(12px,1.5vw,16px) - 1px)";
      label.textContent="On";
    }else{
      zoneFormule.style.display="flex";
      ta.disabled=true;
      ta.style.background="var(--bg)";
      ta.style.color="var(--gray)";
      ta.style.cursor="not-allowed";
      track.style.background="var(--gray-light)";
      thumb.style.background="var(--gray)";
      thumb.style.left="1px";
      label.textContent="Off";
    }

  }

  function genererFormuleAuto(){
    var nbP=lirePrenoms().length;
    if(nbP<2) return "";
    var opt=meilleurMultiplicateur(nbP);
    if(!opt) return "";
    var M=opt.M, D=opt.D, extra=opt.extra;
    var base="1 + (depart + seqService * "+M+" + Math.floor(seqService / "+D+")";
    if(extra) base+=" + Math.floor(seqService / "+extra.replace("f","")+")";
    base+=") % nbPersonnes";
    return base;
  }var elAlgo=document.getElementById("algoBadge");
  if(elAlgo) elAlgo.addEventListener("input",function(){
    sauverStockage();
    if(document.getElementById("formuleToggle").checked){
      var autoFormule=genererFormuleAuto();
      var saisie=this.value.trim();
      const el=document.getElementById("formuleInfo");
      if(el){
        if(saisie===autoFormule||saisie===""){
          el.style.display="inline";el.textContent="G\u00e9n\u00e9rique";el.style.color="var(--primary)";
        }else{
          el.style.display="inline";el.textContent="Custom";el.style.color="var(--danger)";
        }
      }
    }
  });
  var btnRegles=document.getElementById("btnRegles");
  if(btnRegles) btnRegles.addEventListener("click",function(){
    var content=document.getElementById("reglesContent");
    if(content){
      var visible=content.style.display!=="none";
      content.style.display=visible?"none":"block";
      this.textContent=visible?"⊕ Règles":"⊖ Règles";
    }
  });
  var btnReglesFermer=document.getElementById("btnReglesFermer");
  if(btnReglesFermer) btnReglesFermer.addEventListener("click",function(){
    document.getElementById("reglesContent").style.display="none";
    document.getElementById("btnRegles").textContent="⊕ Règles";
  });

  // Bouton Aide
  document.getElementById("btnAide").addEventListener("click",function(){
    document.getElementById("aideContent").style.display="block";
  });
  document.getElementById("btnAideFermer").addEventListener("click",function(){
    document.getElementById("aideContent").style.display="none";
  });

  var btnStats=document.getElementById("btnStatsToggle");
  if(btnStats) btnStats.addEventListener("click",function(){
    var container=document.getElementById("statsContainer");
    var icon=document.getElementById("statsToggleIcon");
    if(container && icon){
      var visible=container.style.display!=="none";
      container.style.display=visible?"none":"block";
      icon.textContent=visible?"\u25b6":"\u25bc";
      if(!visible){
        // Recalculer les stats à l'ouverture
        afficherStatistiques(lirePrenoms(),donneesGenerales,lireCycle());
      }
    }
  });
  // Export de la configuration
  document.getElementById("btnExportConfig").addEventListener("click",function(){
    var data=localStorage.getItem(STORAGE_KEY);
    if(!data){
      alert("Aucune donn\u00e9e \u00e0 exporter. G\u00e9n\u00e9rez d'abord un planning.");
      return;
    }
    var maintenant=new Date();
    var dateStr=maintenant.getFullYear()+"-"+String(maintenant.getMonth()+1).padStart(2,"0")+"-"+String(maintenant.getDate()).padStart(2,"0");
    var titre=document.getElementById("titreTableau").value;
    // Normaliser les accents
    titre=titre.normalize?titre.normalize("NFD").replace(/[\u0300-\u036f]/g,""):titre;
    titre=titre.replace(/[^a-zA-Z0-9_\-]/g,"_").substring(0,30);
    var nomParDefaut=titre+"_"+dateStr+".json";
    var nomSaisi=prompt("Nom du fichier de configuration :", nomParDefaut);
    if(!nomSaisi) return;
    var blob=new Blob([data],{type:"application/json"});
    var url=URL.createObjectURL(blob);
    var a=document.createElement("a");
    a.href=url;
    a.download=nomSaisi;
    a.click();
    URL.revokeObjectURL(url);
  });

  // Import de la configuration
  document.getElementById("btnImportConfig").addEventListener("click",function(){
    document.getElementById("inputImportConfig").click();
  });
  document.getElementById("inputImportConfig").addEventListener("change",function(e){
    var file=e.target.files[0];
    if(!file) return;
    this.value="";
    if (file.size > maxBytes) { alert("Fichier trop volumineux (4 Mo maximum)."); return; }
    var reader=new FileReader();
    reader.onerror=()=>alert("Impossible de lire ce fichier.");
    reader.onload=function(ev){
      try{
        const candidate=ev.target.result;
        const config=decode(candidate);
        if (!confirm("Importer « "+config.titre+" » ("+config.prenoms.length+" personne(s), "+config.donnees.length+" jour(s)) ? La configuration précédente sera conservée pour annuler cet import.")) return;
        replace(localStorage,candidate);
        location.reload();
      }catch(err){
        alert("Import refusé : "+err.message);
      }
    };
    reader.readAsText(file);
  });

  const restoreButton=document.getElementById("restore-import-backup");
  try { restoreButton.hidden=localStorage.getItem(rollbackKey)===null; } catch {}
  restoreButton.addEventListener("click",()=>{
    if (!confirm("Restaurer la configuration d’avant le dernier import ? Le planning actuel sera remplacé.")) return;
    try {
      const previous=localStorage.getItem(rollbackKey);
      decode(previous);
      localStorage.setItem(STORAGE_KEY,previous);
      localStorage.removeItem(rollbackKey);
      location.reload();
    } catch (err) {
      alert("Restauration impossible : "+err.message);
    }
  });


})();
