-- 0008: curation tables — editable without a code deploy (PRD FR-7.2).
-- Seeds are generated from the Python constants they replace;
-- tests/test_curation.py asserts seed/code parity on every run.
CREATE TABLE IF NOT EXISTS pathogen_taxa (
  pattern TEXT PRIMARY KEY,
  added_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS institution_aliases (
  alias TEXT PRIMARY KEY,
  canonical TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS country_aliases (
  alias TEXT PRIMARY KEY,
  iso2 TEXT NOT NULL,
  region TEXT
);

-- Pathogen organism substrings (sync/normalize.py PATHOGEN_KEYWORDS)
INSERT OR IGNORE INTO pathogen_taxa (pattern) VALUES ('klebsiella pneumoniae'), ('staphylococcus aureus'), ('acinetobacter baumannii'), ('pseudomonas aeruginosa'), ('coronavirus'), ('salmonella'), ('escherichia coli');

-- Institution keyword aliases (sync/institutions.py SAUDI_INSTITUTION_KEYWORDS;
-- first canonical match wins, so canonical order follows seed order)
INSERT OR IGNORE INTO institution_aliases (alias, canonical) VALUES
('kaust', 'KAUST'),
('king abdullah university of science and technology', 'KAUST'),
('k.a.u.s.t', 'KAUST'),
('computational bioscience research center', 'KAUST'),
('king saud university', 'King Saud University'),
('ksu ', 'King Saud University'),
('saud university', 'King Saud University'),
('king abdulaziz university', 'King Abdulaziz University'),
('kau ', 'King Abdulaziz University'),
('abdulaziz university', 'King Abdulaziz University'),
('king faisal university', 'King Faisal University'),
('kfu ', 'King Faisal University'),
('faisal university', 'King Faisal University'),
('imam abdulrahman', 'Imam Abdulrahman Bin Faisal University'),
('dammam university', 'Imam Abdulrahman Bin Faisal University'),
('iau ', 'Imam Abdulrahman Bin Faisal University'),
('imam university', 'Imam Abdulrahman Bin Faisal University'),
('taif university', 'Taif University'),
('taif', 'Taif University'),
('qassim university', 'Qassim University'),
('qassim', 'Qassim University'),
('qu ', 'Qassim University'),
('majmaah university', 'Majmaah University'),
('majmaah', 'Majmaah University'),
('king fahd university', 'KFUPM'),
('kfupm', 'KFUPM'),
('princess nourah', 'Princess Nourah University'),
('nourah university', 'Princess Nourah University'),
('pnu', 'Princess Nourah University'),
('king khalid university', 'King Khalid University'),
('kku', 'King Khalid University'),
('umm al-qura', 'Umm Al-Qura University'),
('umm al qura', 'Umm Al-Qura University'),
('uqu', 'Umm Al-Qura University'),
('taibah university', 'Taibah University'),
('taibah', 'Taibah University'),
('jouf university', 'Jouf University'),
('jouf', 'Jouf University'),
('al jouf', 'Jouf University'),
('tabuk university', 'University of Tabuk'),
('tabuk', 'University of Tabuk'),
('northern border university', 'Northern Border University'),
('nbu', 'Northern Border University'),
('hail university', 'University of Hail'),
('university of hail', 'University of Hail'),
('bisha university', 'Bisha University'),
('bisha', 'Bisha University'),
('najran university', 'Najran University'),
('najran', 'Najran University'),
('jazan university', 'Jazan University'),
('jazan', 'Jazan University'),
('king saud bin abdulaziz', 'KSAU-HS'),
('ksau-hs', 'KSAU-HS'),
('alfaisal university', 'Alfaisal University'),
('alfaisal', 'Alfaisal University'),
('effat university', 'Effat University'),
('effat', 'Effat University'),
('dar al hekma', 'Dar Al-Hekma University'),
('dar al-hekma', 'Dar Al-Hekma University'),
('king abdullah international medical', 'KAIMRC'),
('kaimrc', 'KAIMRC'),
('ministry of health', 'Saudi Ministry of Health'),
('moh ', 'Saudi Ministry of Health'),
('saudi ministry', 'Saudi Ministry of Health'),
('king faisal specialist', 'King Faisal Specialist Hospital'),
('kfshtc', 'King Faisal Specialist Hospital'),
('kfsrh', 'King Faisal Specialist Hospital'),
('kfshrc', 'King Faisal Specialist Hospital'),
('kacst', 'King Abdulaziz City for Science and Technology'),
('king abdulaziz city for science', 'King Abdulaziz City for Science and Technology'),
('saudi genome', 'Saudi Genome Program');

-- Country aliases (sync/star.py _COUNTRY_ALIASES + GCC region rule)
INSERT OR IGNORE INTO country_aliases (alias, iso2, region) VALUES
('saudi arabia', 'SA', 'GCC'),
('kingdom of saudi arabia', 'SA', 'GCC'),
('united arab emirates', 'AE', 'GCC'),
('uae', 'AE', 'GCC'),
('qatar', 'QA', 'GCC'),
('bahrain', 'BH', 'GCC'),
('kuwait', 'KW', 'GCC'),
('oman', 'OM', 'GCC'),
('yemen', 'YE', 'MENA');
