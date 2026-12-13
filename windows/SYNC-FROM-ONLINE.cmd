@echo off
rem 24i POS - copy ALL data from the online system onto this PC (asks for Administrator).
rem The PC's current data is backed up first (C:\24iPOS\backups).
powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile -ExecutionPolicy Bypass -NoExit -File ""%~dp0import-from-cloud.ps1""'"
