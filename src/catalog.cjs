const { mark } = require('../ui/i18n.js');
// Texts of the catalog are marked for the dictionary; the windows translate them where
// they are shown (descriptions of these games, tags).
// Explicit identity map: editions are never collapsed by fuzzy title matching.
const catalog = [
  {
    id: 'cyberpunk',
    name: 'Cyberpunk 2077',
    steam: '1091500',
    epic: 'cyberpunk-2077',
    tags: [mark('Ролевая'), mark('Открытый мир')],
    color: '#dbdd47',
    art: 'city',
    desc: mark('Найт-Сити ждёт. Найди своё место в мире корпораций, имплантов и опасных контрактов.'),
  },
  {
    id: 'hades',
    name: 'Hades',
    steam: '1145360',
    epic: 'hades',
    tags: [mark('Экшен'), mark('Рогалик')],
    color: '#ec7456',
    art: 'ember',
    desc: mark('Выберись из подземного царства в компании богов Олимпа. Каждая попытка — новая история.'),
  },
  {
    id: 'control',
    name: 'Control Ultimate Edition',
    steam: '870780',
    epic: 'control',
    tags: [mark('Экшен'), mark('Мистика')],
    color: '#dc574f',
    art: 'architecture',
    desc: mark('Исследуй меняющиеся коридоры Старейшего дома и раскрой тайны Федерального бюро контроля.'),
    noAutoMerge: true,
  },
  {
    id: 'rdr2',
    name: 'Red Dead Redemption 2',
    steam: '1174180',
    epic: 'red-dead-redemption-2',
    tags: [mark('Приключения'), mark('Открытый мир')],
    color: '#dd8d64',
    art: 'mountains',
    desc: mark('Большое путешествие по американскому фронтиру на закате эпохи Дикого Запада.'),
  },
  {
    id: 'hogwarts',
    name: 'Hogwarts Legacy',
    steam: '990080',
    epic: 'hogwarts-legacy',
    tags: [mark('Ролевая'), mark('Магия')],
    color: '#74bfb4',
    art: 'castle',
    desc: mark('Открой собственную историю в мире магии, исследуй замок и земли за его пределами.'),
  },
  {
    id: 'witcher3',
    name: 'The Witcher 3: Wild Hunt',
    steam: '292030',
    epic: 'the-witcher-3-wild-hunt',
    tags: [mark('Ролевая'), mark('Приключения')],
    color: '#b5c7d7',
    art: 'mountains',
    desc: mark('Контракты на чудовищ, непростые решения и путешествие по Северным королевствам.'),
  },
  {
    id: 'metro',
    name: 'Metro Exodus',
    steam: '412020',
    epic: 'metro-exodus',
    tags: [mark('Шутер'), mark('Выживание')],
    color: '#c9ab81',
    art: 'city',
    desc: mark('Покинь московское метро и отправься через постапокалиптическую Россию на «Авроре».'),
  },
  {
    id: 'deathstranding',
    name: 'DEATH STRANDING',
    steam: '1190460',
    epic: 'death-stranding',
    tags: [mark('Приключения'), mark('Исследование')],
    color: '#86b7cd',
    art: 'mountains',
    desc: mark('Соедини разрозненные поселения в мире, изменённом загадочной катастрофой.'),
    noAutoMerge: true,
  },
];
for (const g of catalog) {
  g.image = `assets/covers/${g.steam}.jpg`;
  g.portrait = `assets/covers/${g.steam}-portrait.jpg`;
}
module.exports = { catalog };
