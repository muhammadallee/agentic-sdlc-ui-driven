/**
 * Host, port and service of an Oracle database, with the JDBC prefix or without it. A user name or password in front
 * of the @ does not match, so it can never be stored.
 */
export const ORACLE_URL = /^(?:jdbc:oracle:thin:@)?(?:(?:tcps?:)?\/\/)?[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?:\d{1,5}\/([\w.$#-]+)$/;
export const ORACLE_URL_HELP = 'enter host, port and service without a user name or password, such as jdbc:oracle:thin:@//db.example.com:1521/APPDB';
