import myData from './help/my-data.png';
import period from './help/period.png';
import whatToInclude from './help/what-to-include.png';

/** How to get the zips from Snapchat. The screenshots show no real account. Already open for someone who has nothing to import yet. */
export function ExportHelp({ open }: { open: boolean }) {
  return (
    <details className="export-help" open={open}>
      <summary>Comment récupérer mes médias Snapchat ?</summary>
      <ol>
        <li>
          <h3>Ouvre ton compte Snapchat</h3>
          <p>
            Connecte-toi sur <a href="https://accounts.snapchat.com" target="_blank" rel="noreferrer">accounts.snapchat.com</a>, puis
            clique sur « Mes données ».
          </p>
          <img src={myData} width={590} height={332} loading="lazy" alt="Page du compte Snapchat : « Mes données » est la première ligne de la liste." />
        </li>
        <li>
          <h3>Choisis ce que tu veux récupérer</h3>
          <p>
            Active « Exporter mes souvenirs » (1) et « Exporter des fichiers JSON » (2). Le second sert à retrouver la date exacte et le
            lieu de tes médias. Le reste n’est pas utile ici. Passe ensuite à l’étape suivante, en bas de la page.
          </p>
          <p>
            Sers-toi des deux interrupteurs plutôt que du gros bouton bleu « Demander uniquement des souvenirs », qui risque de laisser
            de côté les fichiers JSON.
          </p>
          <img src={whatToInclude} width={1155} height={645} loading="lazy" alt="Les deux interrupteurs à activer : « Exporter mes souvenirs » et « Exporter des fichiers JSON »." />
        </li>
        <li>
          <h3>Demande tous tes médias</h3>
          <p>Choisis « Depuis toujours » (1), vérifie ton adresse e-mail (2), puis clique sur « Envoyer » (3).</p>
          <img src={period} width={1191} height={642} loading="lazy" alt="Le choix « Depuis toujours », le champ de l’adresse e-mail et le bouton « Envoyer »." />
        </li>
        <li>
          <h3>Télécharge tous les zips</h3>
          <p>
            Snapchat t’envoie un e-mail quand c’est prêt, parfois après plusieurs heures. Télécharge vite tous les zips, car le lien
            finit par expirer. Mets-les dans un même dossier, sans les ouvrir ni les décompresser.
          </p>
        </li>
        <li>
          <h3>Reviens ici</h3>
          <p>Clique sur « Choisir le dossier » juste en dessous, et sélectionne tes zips.</p>
        </li>
      </ol>
    </details>
  );
}
