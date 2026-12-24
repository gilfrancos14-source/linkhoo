-- Alignement documentaire : missions.pricing_source reçoit désormais les valeurs
-- émises par le backend (google | ors | osrm | fallback | mixed), et non plus
-- seulement « osrm | fallback | mixed ». Aucun changement de données :
-- seule la documentation de la colonne est mise à jour.
COMMENT ON COLUMN missions.pricing_source IS 'Source du calcul tarifaire : google | ors | osrm | fallback | mixed';