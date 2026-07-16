@echo off
cd /d "%~dp0.."
npm.cmd run local 1>>".local-server.log" 2>>".local-server-error.log"
