export const COMMON_PARAMETERS = "debug/db? erroraction/ea errorvariable/ev informationaction/infa informationvariable/iv outbuffer/ob outvariable/ov pipelinevariable/pv verbose/vb? warningaction/wa warningvariable/wv progressaction/proga";

export const CMDLET_PARAMETERS = new Map([
  ["out-file", "append? confirm/cf? encoding filepath/path force? inputobject literalpath/pspath/lp noclobber/nooverwrite? nonewline? whatif/wi? width"],
  ["set-content", "confirm/cf? credential encoding exclude filter force? include literalpath/pspath/lp nonewline? passthru? path stream usetransaction/usetx? value whatif/wi? asbytestream?"],
  ["add-content", "confirm/cf? credential encoding exclude filter force? include literalpath/pspath/lp nonewline? passthru? path stream usetransaction/usetx? value whatif/wi? asbytestream?"],
  ["tee-object", "append? filepath/path inputobject literalpath/pspath/lp variable encoding"],
  ["new-item", "confirm/cf? credential force? itemtype/type name path usetransaction/usetx? value/target whatif/wi?"],
  ["mkdir", "confirm/cf? credential force? name path usetransaction/usetx? value whatif/wi?"],
  ["copy-item", "confirm/cf? container? credential destination exclude filter force? fromsession include literalpath/pspath/lp passthru? path recurse? tosession usetransaction/usetx? whatif/wi?"],
  ["move-item", "confirm/cf? credential destination exclude filter force? include literalpath/pspath/lp passthru? path usetransaction/usetx? whatif/wi?"],
  ["export-csv", "append? confirm/cf? delimiter encoding force? inputobject literalpath/pspath/lp noclobber/nooverwrite? notypeinformation/nti? path useculture? whatif/wi? includetypeinformation/iti? noheader? quotefields/qf usequotes/uq"],
  ["export-clixml", "confirm/cf? depth encoding force? inputobject literalpath/pspath/lp noclobber/nooverwrite? path whatif/wi?"],
  ["start-transcript", "append? confirm/cf? force? includeinvocationheader? literalpath/pspath/lp noclobber/nooverwrite? outputdirectory path whatif/wi?"],
  ["compress-archive", "compressionlevel confirm/cf? destinationpath force? literalpath/pspath/lp path update? whatif/wi? passthru?"],
  ["expand-archive", "confirm/cf? destinationpath force? literalpath/pspath/lp path whatif/wi? passthru?"],
  ["invoke-webrequest", "body certificate certificatethumbprint contenttype credential disablekeepalive? headers infile maximumredirection method outfile passthru? proxy proxycredential proxyusedefaultcredentials? sessionvariable/sv timeoutsec transferencoding uri usebasicparsing? usedefaultcredentials? useragent websession allowinsecureredirect? allowunencryptedauthentication? authentication custommethod/cm form httpversion maximumretrycount noproxy? preserveauthorizationonredirect? resume? retryintervalsec skipcertificatecheck? skipheadervalidation? skiphttperrorcheck? sslprotocol token"],
  ["invoke-restmethod", "body certificate certificatethumbprint contenttype credential disablekeepalive? headers infile maximumredirection method outfile passthru? proxy proxycredential proxyusedefaultcredentials? sessionvariable/sv timeoutsec transferencoding uri usebasicparsing? usedefaultcredentials? useragent websession allowinsecureredirect? allowunencryptedauthentication? authentication custommethod/cm followrellink/fl? form httpversion maximumfollowrellink/ml maximumretrycount noproxy? preserveauthorizationonredirect? responseheadersvariable/rhv resume? retryintervalsec skipcertificatecheck? skipheadervalidation? skiphttperrorcheck? sslprotocol statuscodevariable token"],
  ["start-process", "argumentlist/args credential/runas filepath/pspath loaduserprofile/lup? nonewwindow/nnw? passthru? redirectstandarderror/rse redirectstandardinput/rsi redirectstandardoutput/rso usenewenvironment? verb wait? windowstyle workingdirectory environment"],
]);
