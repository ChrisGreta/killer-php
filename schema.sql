-- KILLER — schéma de la base (MySQL / MariaDB).
-- La table est aussi créée automatiquement par api.php (premier appel) et par install.php.
-- Import direct possible dans phpMyAdmin, base sélectionnée : tout est idempotent.

CREATE TABLE IF NOT EXISTS `killer_etat` (
  `id` TINYINT UNSIGNED NOT NULL,
  `etat` LONGTEXT NOT NULL,
  `maj_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
