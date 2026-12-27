export const MIN_CONCURRENT_IN_PROGRESS = 1;
export const MAX_CONCURRENT_IN_PROGRESS = 20;
export const DEFAULT_MAX_CONCURRENT_IN_PROGRESS = 1;

export const EVENT = {
  appName: 'NJMS Arogya Health Camp 2026',
  title: 'NJMS Arogya Health Camp 2026',
  programme: 'Arogya Seva Abhiyan',
  campLabel: 'Arogya Health Camp 2026',
  memorial: 'Held in pious memory of Late Smt. Sushiladevi Gopaladasji Daga',
  memorialName: 'Late Smt. Sushiladevi Gopaladasji Daga',
  memorialPhoto: '/memorial.jpg',
  poster: '/camp-poster.jpg',
  organiser: {
    name: 'Nagpur Jila Maheshwari Sabha',
    nameMr: 'नागपूर जिल्हा माहेश्वरी सभा',
    parent: 'Vidarbha Pradeshik Maheshwari Sangathan',
  },
  officeBearers: [
    { role: 'President', name: 'Haresh Soni' },
    { role: 'Secretary', name: 'Sumit Chandak' },
    { role: 'Health Coordinator', name: 'Dr. Vinod Chandak' },
    { role: 'Health Coordinator', name: 'Girdhar Chandak' },
    { role: 'Coordinator', name: 'Govind Jhanwar' },
  ],
  date: 'Sunday, 27 December 2026',
  dateShort: '27 December 2026',
  time: '9:00 AM to 2:00 PM',
  venue: 'Shri Badi Marwadi Maheshwari Bhavan, Hiwri Nagar, Nagpur',
};

export const SLOT_CAPACITY = 40;
export const MIN_SLOT_CAPACITY = 1;
export const MAX_SLOT_CAPACITY = 300;

export const SLOTS = [
  { id: 'S1', index: 1, label: '9:00 AM – 10:00 AM', start: '9:00 AM', end: '10:00 AM', capacity: SLOT_CAPACITY },
  { id: 'S2', index: 2, label: '10:00 AM – 11:00 AM', start: '10:00 AM', end: '11:00 AM', capacity: SLOT_CAPACITY },
  { id: 'S3', index: 3, label: '11:00 AM – 12:00 PM', start: '11:00 AM', end: '12:00 PM', capacity: SLOT_CAPACITY },
  { id: 'S4', index: 4, label: '12:00 PM – 1:00 PM', start: '12:00 PM', end: '1:00 PM', capacity: SLOT_CAPACITY },
  { id: 'S5', index: 5, label: '1:00 PM – 2:00 PM', start: '1:00 PM', end: '2:00 PM', capacity: SLOT_CAPACITY },
];

export const SPECIALTIES = [
  {
    id: 'ent',
    formLabel: 'ENT',
    short: 'ENT',
    department: 'ENT / Ear, Nose, Throat',
    doctor: 'Dr. Madanji Kapre',
    photo: '/doctors/dr-kapre.jpg',
    summary: 'Ear, nose and throat examination, allergy and hearing complaints.',
  },
  {
    id: 'skin',
    formLabel: 'Skin/Hair/Cosmetology',
    short: 'Skin & Hair',
    department: 'Trichology & Cosmetology (Skin, Hair & Aesthetics)',
    doctor: 'Dr. Gokulji Mandhane',
    photo: '/doctors/dr-mandhane.jpg',
    summary: 'Skin, hair fall, scalp and cosmetic dermatology guidance.',
  },
  {
    id: 'pulmo',
    formLabel: 'Pulmonology/Chest',
    short: 'Pulmonology',
    department: 'Interventional Pulmonology (Respiratory & Chest Diseases)',
    doctor: 'Dr. Puneetji Jhanwar',
    photo: '/doctors/dr-jhanwar.jpg',
    summary: 'Asthma, cough, breathlessness and chest-related evaluation.',
  },
];

export const SOURCE_LABELS = {
  online: 'Online',
  offline: 'Offline Upload',
  walkin: 'Walk-in',
};

export const STATUS_LABELS = {
  waiting: 'Waiting',
  'in-progress': 'In-Progress',
  completed: 'Completed',
  absent: 'Absent',
};

export const PUBLIC_VIEWS = ['registration', 'queue', 'closed'];

export const PUBLIC_VIEW_LABELS = {
  registration: 'Registration Page',
  queue: 'Live Queue Display Page',
  closed: 'Camp Closed / Not Started',
};
