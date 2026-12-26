-- Runs once, when the MySQL volume is first created.
CREATE DATABASE IF NOT EXISTS tomato_test;
GRANT ALL PRIVILEGES ON tomato_test.* TO 'tomato'@'%';
